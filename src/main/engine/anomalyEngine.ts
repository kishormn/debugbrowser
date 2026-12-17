import {
  DEFAULT_RULE_THRESHOLDS,
  type Anomaly,
  type AnomalySeverity,
  type BaselineComparison,
  type ConsoleEntry,
  type NetworkEntry,
  type RouteBaseline,
  type RuleThresholds,
  type TabTelemetrySnapshot,
  type TelemetryEvent,
  type VitalSnapshot
} from '../../shared/types';
import {
  BaselineStore,
  normalizeRouteKey,
  type RouteVisitSample
} from '../persistence/baselineStore';
import { extractDomain, SettingsStore } from '../persistence/settingsStore';
import { computeHealthSummary } from './healthScore';
import { evaluateDomA11yEvent } from './rules/domA11yRules';
import {
  createDuplicateBurstDraft,
  evaluateNetworkEvent,
  NETWORK_DEFAULTS
} from './rules/networkRules';
import { evaluatePerformanceEvent } from './rules/performanceRules';
import { evaluateBaselineRegressions } from './rules/regressionRules';
import { evaluateRuntimeEvent } from './rules/runtimeRules';
import { evaluateSecurityEvent } from './rules/securityRules';
import { type AnomalyDraft, normalizeUrlForFingerprint } from './rules/types';

const MAX_CONSOLE_ENTRIES = 300;
const MAX_NETWORK_ENTRIES = 400;
const MAX_HEAP_SAMPLES = 40;
const MAX_LONG_TASKS = 50;
const CORS_CORRELATION_WINDOW_MS = 3000;
const CONSOLE_STORM_WINDOW_MS = 2000;
const CONSOLE_STORM_THRESHOLD = 5;

const SEVERITY_RANK: Record<AnomalySeverity, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  low: 2,
  info: 1
};

export interface AnomalyEngineDeps {
  settingsStore?: SettingsStore;
  baselineStore?: BaselineStore;
}

export class AnomalyEngine {
  private readonly tabId: string;
  private readonly settingsStore?: SettingsStore;
  private readonly baselineStore?: BaselineStore;

  private pageUrl = '';
  private domain = '';
  private routeKey = '';
  private activeBaseline: RouteBaseline | null = null;
  private baselineCommittedForVisit = false;
  private idSeq = 0;

  private anomaliesByFingerprint = new Map<string, Anomaly>();
  private dismissedIds = new Set<string>();
  private localMutedRules = new Set<string>();

  private consoleEntries: ConsoleEntry[] = [];
  private networkMap = new Map<string, NetworkEntry>();
  private networkOrder: string[] = [];

  private vitals: VitalSnapshot = this.createEmptyVitals();

  // Sliding windows for correlation & burst detection
  private recentCorsAnomalies: Array<{ fingerprint: string; url: string; timestamp: number }> = [];
  private recentRequestTimestamps = new Map<string, number[]>();
  private recentConsoleErrorTimestamps = new Map<string, number[]>();

  constructor(tabId: string, deps: AnomalyEngineDeps = {}) {
    this.tabId = tabId;
    this.settingsStore = deps.settingsStore;
    this.baselineStore = deps.baselineStore;
  }

  private createEmptyVitals(): VitalSnapshot {
    return {
      lcpMs: null,
      lcpSelector: null,
      clsScore: 0,
      clsSelectors: [],
      longTasks: [],
      domNodeCount: null,
      jsHeapUsedBytes: null,
      jsHeapHistory: [],
      layoutCount: null
    };
  }

  private nextId(prefix: string): string {
    this.idSeq += 1;
    return `${this.tabId}-${prefix}-${this.idSeq}`;
  }

  private getThresholds(): RuleThresholds {
    return this.settingsStore?.getThresholds() ?? DEFAULT_RULE_THRESHOLDS;
  }

  private getEffectiveMutedRules(): Set<string> {
    if (this.settingsStore) {
      return new Set(this.settingsStore.getEffectiveMutedRules(this.domain));
    }
    return this.localMutedRules;
  }

  public getDomain(): string {
    return this.domain;
  }

  public getRouteKey(): string {
    return this.routeKey;
  }

  public setPageUrl(url: string): void {
    this.pageUrl = url;
    this.domain = extractDomain(url);
    const nextRoute = normalizeRouteKey(url);
    if (nextRoute && nextRoute !== this.routeKey) {
      this.routeKey = nextRoute;
      this.activeBaseline = this.baselineStore?.getBaseline(nextRoute) ?? null;
      this.baselineCommittedForVisit = false;
    }
  }

  public resetForNavigation(newUrl: string): void {
    // Persist completed visit metrics into BaselineStore before clearing
    this.commitVisitBaseline();

    this.pageUrl = newUrl;
    this.domain = extractDomain(newUrl);
    this.routeKey = normalizeRouteKey(newUrl);
    this.activeBaseline = this.baselineStore?.getBaseline(this.routeKey) ?? null;
    this.baselineCommittedForVisit = false;

    this.anomaliesByFingerprint.clear();
    this.dismissedIds.clear();
    this.consoleEntries = [];
    this.networkMap.clear();
    this.networkOrder = [];
    this.vitals = this.createEmptyVitals();
    this.recentCorsAnomalies = [];
    this.recentRequestTimestamps.clear();
    this.recentConsoleErrorTimestamps.clear();
  }

  public refreshBaseline(): void {
    this.activeBaseline = this.baselineStore?.getBaseline(this.routeKey) ?? null;
    // Remove stale regression anomalies if baseline was reset
    if (!this.activeBaseline) {
      for (const [fp, anomaly] of this.anomaliesByFingerprint.entries()) {
        if (anomaly.category === 'regression') {
          this.anomaliesByFingerprint.delete(fp);
        }
      }
    }
  }

  public commitVisitBaseline(): void {
    if (!this.baselineStore || !this.routeKey || this.baselineCommittedForVisit) return;
    const sample = this.computeCurrentVisitSample();
    if (
      sample.totalTransferBytes === 0 &&
      sample.domNodeCount === 0 &&
      sample.avgRequestLatencyMs === 0
    ) {
      return;
    }
    this.baselineStore.recordVisit(this.routeKey, sample);
    this.baselineCommittedForVisit = true;
  }

  public dismissAnomaly(anomalyId: string): void {
    this.dismissedIds.add(anomalyId);
    for (const anomaly of this.anomaliesByFingerprint.values()) {
      if (anomaly.id === anomalyId) {
        anomaly.dismissed = true;
      }
    }
  }

  public toggleMuteRule(ruleId: string, scope: 'domain' | 'global' = 'domain'): void {
    if (this.settingsStore) {
      const targetDomain = scope === 'domain' && this.domain ? this.domain : undefined;
      this.settingsStore.toggleMutedRule(ruleId, targetDomain);
      return;
    }
    if (this.localMutedRules.has(ruleId)) {
      this.localMutedRules.delete(ruleId);
    } else {
      this.localMutedRules.add(ruleId);
    }
  }

  public attachResolvedStackTrace(
    rawStackTrace: string,
    resolvedStackTrace: string,
    sourceSnippet?: string
  ): boolean {
    let updated = false;
    for (const anomaly of this.anomaliesByFingerprint.values()) {
      if (anomaly.evidence.stackTrace === rawStackTrace) {
        anomaly.evidence.resolvedStackTrace = resolvedStackTrace;
        if (sourceSnippet) {
          anomaly.evidence.sourceSnippet = sourceSnippet;
        }
        updated = true;
      }
    }
    for (const entry of this.consoleEntries) {
      if (entry.stackTrace === rawStackTrace) {
        entry.resolvedStackTrace = resolvedStackTrace;
        updated = true;
      }
    }
    return updated;
  }

  public ingest(event: TelemetryEvent): Anomaly[] {
    const affected: Anomaly[] = [];
    const thresholds = this.getThresholds();

    // 1. Update live telemetry stores first
    this.recordTelemetryState(event);

    // 2. Check cross-domain CORS correlation before creating standalone runtime/log alerts
    if (this.tryCorrelateCorsSignal(event)) {
      return affected;
    }

    // 3. Evaluate deterministic rule suites using active thresholds
    const drafts: AnomalyDraft[] = [];

    const runtimeDraft = evaluateRuntimeEvent(event);
    if (runtimeDraft) drafts.push(runtimeDraft);

    drafts.push(...evaluateNetworkEvent(event, thresholds));

    const securityDraft = evaluateSecurityEvent(event);
    if (securityDraft) drafts.push(securityDraft);

    drafts.push(...evaluatePerformanceEvent(event, this.vitals.jsHeapHistory, thresholds));

    const domDraft = evaluateDomA11yEvent(event);
    if (domDraft) drafts.push(domDraft);

    // 4. Stateful duplicate-request burst detection
    if (event.type === 'network_request_start') {
      const burstDraft = this.checkDuplicateRequestBurst(event, thresholds);
      if (burstDraft) drafts.push(burstDraft);
    }

    // 5. Cross-visit baseline regression evaluation on network finish / perf sample
    if (
      this.activeBaseline &&
      (event.type === 'network_finished' ||
        event.type === 'perf_metrics' ||
        event.type === 'page_observer_lcp')
    ) {
      const comparison = this.computeBaselineComparison();
      drafts.push(...evaluateBaselineRegressions(comparison, thresholds));
    }

    // 6. Upsert drafts with deduplication & storm escalation
    for (const draft of drafts) {
      const anomaly = this.upsertAnomaly(draft, event.timestamp);
      affected.push(anomaly);

      if (event.type === 'console_message' && this.consoleEntries.length > 0) {
        this.consoleEntries[this.consoleEntries.length - 1].anomalyId = anomaly.id;
      }
      if (
        (event.type === 'network_request_start' ||
          event.type === 'network_response' ||
          event.type === 'network_finished' ||
          event.type === 'network_failed') &&
        this.networkMap.has(event.requestId)
      ) {
        const net = this.networkMap.get(event.requestId)!;
        if (!net.anomalyIds.includes(anomaly.id)) {
          net.anomalyIds.push(anomaly.id);
        }
      }

      if (draft.ruleId === 'network-cors-blocked') {
        this.recentCorsAnomalies.push({
          fingerprint: draft.fingerprint,
          url: draft.evidence.url ?? '',
          timestamp: event.timestamp
        });
      }
    }

    // 7. Check console error storm escalation
    if (event.type === 'console_message' && event.level === 'error' && affected.length > 0) {
      this.checkConsoleStormEscalation(affected[0], event.timestamp);
    }

    return affected;
  }

  private computeCurrentVisitSample(): RouteVisitSample {
    let durationSum = 0;
    let durationCount = 0;
    let totalBytes = 0;

    for (const net of this.networkMap.values()) {
      if (typeof net.durationMs === 'number' && net.durationMs > 0) {
        durationSum += net.durationMs;
        durationCount += 1;
      }
      if (typeof net.encodedDataLength === 'number' && net.encodedDataLength > 0) {
        totalBytes += net.encodedDataLength;
      }
    }

    return {
      avgRequestLatencyMs: durationCount > 0 ? durationSum / durationCount : 0,
      totalTransferBytes: totalBytes,
      domNodeCount: this.vitals.domNodeCount ?? 0,
      lcpMs: this.vitals.lcpMs
    };
  }

  private computeBaselineComparison(): BaselineComparison | null {
    if (!this.activeBaseline || !this.routeKey) return null;
    const sample = this.computeCurrentVisitSample();
    const pctDelta = (curr: number | null, base: number | null): number | null => {
      if (curr === null || base === null || base <= 0 || curr <= 0) return null;
      return ((curr - base) / base) * 100;
    };

    return {
      routeKey: this.routeKey,
      visitCount: this.activeBaseline.visitCount,
      baseline: this.activeBaseline,
      current: {
        avgRequestLatencyMs: Math.round(sample.avgRequestLatencyMs),
        totalTransferBytes: sample.totalTransferBytes,
        domNodeCount: this.vitals.domNodeCount,
        lcpMs: this.vitals.lcpMs
      },
      deltas: {
        latencyPct: pctDelta(sample.avgRequestLatencyMs, this.activeBaseline.avgRequestLatencyMs),
        bundlePct: pctDelta(sample.totalTransferBytes, this.activeBaseline.totalTransferBytes),
        domPct: pctDelta(this.vitals.domNodeCount, this.activeBaseline.domNodeCount),
        lcpPct: pctDelta(this.vitals.lcpMs, this.activeBaseline.lcpMs)
      }
    };
  }

  private recordTelemetryState(event: TelemetryEvent): void {
    switch (event.type) {
      case 'console_message': {
        this.consoleEntries.push({
          id: this.nextId('con'),
          level: event.level,
          text: event.text,
          timestamp: event.timestamp,
          url: event.url,
          lineNumber: event.lineNumber,
          stackTrace: event.stackTrace,
          resolvedStackTrace: event.resolvedStackTrace
        });
        if (this.consoleEntries.length > MAX_CONSOLE_ENTRIES) {
          this.consoleEntries.shift();
        }
        break;
      }

      case 'runtime_exception': {
        this.consoleEntries.push({
          id: this.nextId('exc'),
          level: 'error',
          text: `${event.isUnhandledRejection ? 'Unhandled Rejection: ' : ''}${event.message}`,
          timestamp: event.timestamp,
          source: 'exception',
          url: event.url,
          lineNumber: event.lineNumber,
          stackTrace: event.stackTrace,
          resolvedStackTrace: event.resolvedStackTrace
        });
        if (this.consoleEntries.length > MAX_CONSOLE_ENTRIES) {
          this.consoleEntries.shift();
        }
        break;
      }

      case 'browser_log': {
        const mappedLevel =
          event.level === 'error'
            ? 'error'
            : event.level === 'warning'
              ? 'warning'
              : event.level === 'verbose'
                ? 'debug'
                : 'info';
        this.consoleEntries.push({
          id: this.nextId('log'),
          level: mappedLevel,
          text: `[${event.source}] ${event.text}`,
          timestamp: event.timestamp,
          source: event.source,
          url: event.url,
          lineNumber: event.lineNumber
        });
        if (this.consoleEntries.length > MAX_CONSOLE_ENTRIES) {
          this.consoleEntries.shift();
        }
        break;
      }

      case 'network_request_start': {
        const entry: NetworkEntry = {
          requestId: event.requestId,
          url: event.url,
          method: event.method,
          resourceType: event.resourceType,
          requestHeaders: event.requestHeaders,
          postData: event.postData,
          startTime: event.timestamp,
          mixedContent:
            event.pageUrl.startsWith('https://') &&
            event.url.startsWith('http://') &&
            !event.url.startsWith('http://localhost') &&
            !event.url.startsWith('http://127.0.0.1'),
          anomalyIds: []
        };
        this.networkMap.set(event.requestId, entry);
        this.networkOrder.push(event.requestId);
        if (this.networkOrder.length > MAX_NETWORK_ENTRIES) {
          const oldest = this.networkOrder.shift();
          if (oldest) this.networkMap.delete(oldest);
        }
        break;
      }

      case 'network_response': {
        const existing = this.networkMap.get(event.requestId);
        if (existing) {
          existing.status = event.status;
          existing.statusText = event.statusText;
          existing.mimeType = event.mimeType;
          existing.responseHeaders = event.responseHeaders;
          existing.responseTime = event.timestamp;
          existing.ttfbMs = event.ttfbMs;
        } else {
          const entry: NetworkEntry = {
            requestId: event.requestId,
            url: event.url,
            method: event.method,
            resourceType: event.resourceType,
            status: event.status,
            statusText: event.statusText,
            mimeType: event.mimeType,
            responseHeaders: event.responseHeaders,
            startTime: event.timestamp,
            responseTime: event.timestamp,
            ttfbMs: event.ttfbMs,
            anomalyIds: []
          };
          this.networkMap.set(event.requestId, entry);
          this.networkOrder.push(event.requestId);
        }
        break;
      }

      case 'network_finished': {
        const existing = this.networkMap.get(event.requestId);
        if (existing) {
          existing.endTime = event.timestamp;
          existing.durationMs = event.durationMs;
          existing.encodedDataLength = event.encodedDataLength;
        }
        break;
      }

      case 'network_failed': {
        const existing = this.networkMap.get(event.requestId);
        if (existing) {
          existing.endTime = event.timestamp;
          existing.failed = !event.canceled;
          existing.errorText = event.errorText;
          existing.blockedReason = event.blockedReason;
          existing.corsError = event.corsError;
          existing.durationMs = Math.max(0, event.timestamp - existing.startTime);
        }
        break;
      }

      case 'perf_metrics': {
        this.vitals.domNodeCount = event.domNodeCount;
        this.vitals.jsHeapUsedBytes = event.jsHeapUsedBytes;
        this.vitals.layoutCount = event.layoutCount;
        this.vitals.jsHeapHistory.push({
          timestamp: event.timestamp,
          usedBytes: event.jsHeapUsedBytes
        });
        if (this.vitals.jsHeapHistory.length > MAX_HEAP_SAMPLES) {
          this.vitals.jsHeapHistory.shift();
        }
        break;
      }

      case 'page_observer_cls': {
        this.vitals.clsScore = Math.max(this.vitals.clsScore, event.cumulativeScore);
        for (const sel of event.selectors) {
          if (sel && !this.vitals.clsSelectors.includes(sel)) {
            this.vitals.clsSelectors.push(sel);
          }
        }
        break;
      }

      case 'page_observer_lcp': {
        this.vitals.lcpMs = event.valueMs;
        if (event.selector) {
          this.vitals.lcpSelector = event.selector;
        }
        break;
      }

      case 'page_observer_long_task': {
        this.vitals.longTasks.push({
          id: this.nextId('lt'),
          durationMs: event.durationMs,
          startTime: event.startTime,
          name: event.name,
          timestamp: event.timestamp
        });
        if (this.vitals.longTasks.length > MAX_LONG_TASKS) {
          this.vitals.longTasks.shift();
        }
        break;
      }

      default:
        break;
    }
  }

  private tryCorrelateCorsSignal(event: TelemetryEvent): boolean {
    const now = event.timestamp;
    this.recentCorsAnomalies = this.recentCorsAnomalies.filter(
      (item) => now - item.timestamp <= CORS_CORRELATION_WINDOW_MS
    );

    if (event.type === 'browser_log') {
      const lower = event.text.toLowerCase();
      if (lower.includes('cors policy') || lower.includes('access-control-allow-origin')) {
        const match =
          this.recentCorsAnomalies.find(
            (item) => item.url && event.text.includes(normalizeUrlForFingerprint(item.url))
          ) ?? this.recentCorsAnomalies[this.recentCorsAnomalies.length - 1];

        if (match) {
          const existing = this.anomaliesByFingerprint.get(match.fingerprint);
          if (existing) {
            const signals = existing.evidence.correlatedSignals ?? [];
            if (!signals.includes('Browser Log (CORS policy violation)')) {
              signals.push('Browser Log (CORS policy violation)');
            }
            existing.evidence.correlatedSignals = signals;
            existing.description = event.text;
            existing.lastSeenAt = now;
            return true;
          }
        }

        const urlMatch = event.text.match(/https?:\/\/[^\s'"]+/);
        const targetUrl = urlMatch ? urlMatch[0] : event.url ?? 'cross-origin resource';
        const fp = `network-cors:${normalizeUrlForFingerprint(targetUrl)}`;
        const anomaly = this.upsertAnomaly(
          {
            fingerprint: fp,
            ruleId: 'network-cors-blocked',
            category: 'network',
            severity: 'critical',
            title: `CORS Request Blocked (${normalizeUrlForFingerprint(targetUrl)})`,
            description: event.text,
            likelyCause:
              'The target server did not include a matching `Access-Control-Allow-Origin` header for this origin.',
            suggestedFix:
              'Configure CORS response headers on the target API server or route the request through a same-origin proxy.',
            evidence: {
              url: targetUrl,
              errorText: event.text,
              correlatedSignals: ['Browser Log (CORS policy violation)']
            }
          },
          now
        );
        this.recentCorsAnomalies.push({
          fingerprint: anomaly.fingerprint,
          url: targetUrl,
          timestamp: now
        });
        return true;
      }
    }

    if (
      event.type === 'runtime_exception' &&
      event.message.toLowerCase().includes('failed to fetch') &&
      this.recentCorsAnomalies.length > 0
    ) {
      const latest = this.recentCorsAnomalies[this.recentCorsAnomalies.length - 1];
      const existing = this.anomaliesByFingerprint.get(latest.fingerprint);
      if (existing) {
        const signals = existing.evidence.correlatedSignals ?? [];
        if (!signals.includes('Runtime Exception (TypeError: Failed to fetch)')) {
          signals.push('Runtime Exception (TypeError: Failed to fetch)');
        }
        existing.evidence.correlatedSignals = signals;
        if (!existing.evidence.stackTrace && event.stackTrace) {
          existing.evidence.stackTrace = event.stackTrace;
        }
        existing.lastSeenAt = now;
        return true;
      }
    }

    return false;
  }

  private checkDuplicateRequestBurst(
    event: Extract<TelemetryEvent, { type: 'network_request_start' }>,
    thresholds: RuleThresholds
  ): AnomalyDraft | null {
    if (event.resourceType !== 'Fetch' && event.resourceType !== 'XHR') {
      return null;
    }
    const key = `${event.method}:${event.url}`;
    const timestamps = (this.recentRequestTimestamps.get(key) ?? []).filter(
      (ts) => event.timestamp - ts <= NETWORK_DEFAULTS.DUPLICATE_WINDOW_MS
    );
    timestamps.push(event.timestamp);
    this.recentRequestTimestamps.set(key, timestamps);

    if (timestamps.length >= thresholds.duplicateBurstCount) {
      return createDuplicateBurstDraft(event.method, event.url, timestamps.length);
    }
    return null;
  }

  private checkConsoleStormEscalation(anomaly: Anomaly, timestamp: number): void {
    const timestamps = (this.recentConsoleErrorTimestamps.get(anomaly.fingerprint) ?? []).filter(
      (ts) => timestamp - ts <= CONSOLE_STORM_WINDOW_MS
    );
    timestamps.push(timestamp);
    this.recentConsoleErrorTimestamps.set(anomaly.fingerprint, timestamps);

    if (timestamps.length >= CONSOLE_STORM_THRESHOLD) {
      anomaly.severity = 'critical';
      if (!anomaly.title.startsWith('[Storm]')) {
        anomaly.title = `[Storm] ${anomaly.title}`;
      }
      anomaly.likelyCause =
        'Repeated console error burst detected (≥ 5 occurrences within 2 seconds), commonly caused by a broken render loop, timer, or animation frame callback.';
    }
  }

  private upsertAnomaly(draft: AnomalyDraft, timestamp: number): Anomaly {
    const existing = this.anomaliesByFingerprint.get(draft.fingerprint);
    if (existing) {
      existing.count += 1;
      existing.lastSeenAt = timestamp;
      if (SEVERITY_RANK[draft.severity] > SEVERITY_RANK[existing.severity]) {
        existing.severity = draft.severity;
      }
      existing.title = draft.title;
      existing.description = draft.description;
      existing.evidence = {
        ...existing.evidence,
        ...draft.evidence,
        correlatedSignals:
          draft.evidence.correlatedSignals ?? existing.evidence.correlatedSignals
      };
      return existing;
    }

    const created: Anomaly = {
      id: this.nextId('anm'),
      fingerprint: draft.fingerprint,
      ruleId: draft.ruleId,
      category: draft.category,
      severity: draft.severity,
      title: draft.title,
      description: draft.description,
      likelyCause: draft.likelyCause,
      suggestedFix: draft.suggestedFix,
      count: 1,
      firstSeenAt: timestamp,
      lastSeenAt: timestamp,
      evidence: draft.evidence,
      dismissed: false
    };
    this.anomaliesByFingerprint.set(draft.fingerprint, created);
    return created;
  }

  public getSnapshot(): TabTelemetrySnapshot {
    const anomalies = Array.from(this.anomaliesByFingerprint.values()).sort((a, b) => {
      const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
      if (sevDiff !== 0) return sevDiff;
      return b.lastSeenAt - a.lastSeenAt;
    });

    const networkEntries = this.networkOrder
      .map((id) => this.networkMap.get(id))
      .filter((entry): entry is NetworkEntry => entry !== undefined);

    const effectiveMuted = this.getEffectiveMutedRules();
    const health = computeHealthSummary(anomalies, effectiveMuted);

    return {
      tabId: this.tabId,
      url: this.pageUrl,
      domain: this.domain,
      anomalies,
      consoleEntries: [...this.consoleEntries],
      networkEntries,
      vitals: {
        ...this.vitals,
        clsSelectors: [...this.vitals.clsSelectors],
        longTasks: [...this.vitals.longTasks],
        jsHeapHistory: [...this.vitals.jsHeapHistory]
      },
      health,
      mutedRules: Array.from(effectiveMuted),
      baselineComparison: this.computeBaselineComparison()
    };
  }

  public formatMarkdownReport(): string {
    const snap = this.getSnapshot();
    const muted = new Set(snap.mutedRules);
    const active = snap.anomalies.filter((a) => !a.dismissed && !muted.has(a.ruleId));

    const lines: string[] = [
      `# DebugBrowser Diagnostic Report`,
      '',
      `- **URL:** ${snap.url || '(none)'}`,
      `- **Captured At:** ${new Date().toISOString()}`,
      `- **Health Score:** ${snap.health.score}/100 (Grade ${snap.health.grade})`,
      `- **Active Anomalies:** ${active.length} (Critical: ${snap.health.countsBySeverity.critical}, High: ${snap.health.countsBySeverity.high}, Medium: ${snap.health.countsBySeverity.medium}, Low: ${snap.health.countsBySeverity.low})`,
      ''
    ];

    if (snap.vitals.lcpMs !== null || snap.vitals.clsScore > 0 || snap.vitals.domNodeCount !== null) {
      lines.push('## Core Web Vitals & Runtime Metrics', '');
      if (snap.vitals.lcpMs !== null) lines.push(`- **LCP:** ${Math.round(snap.vitals.lcpMs)} ms`);
      lines.push(`- **CLS:** ${snap.vitals.clsScore.toFixed(3)}`);
      if (snap.vitals.domNodeCount !== null) lines.push(`- **DOM Nodes:** ${snap.vitals.domNodeCount}`);
      if (snap.vitals.jsHeapUsedBytes !== null) {
        lines.push(`- **JS Heap:** ${(snap.vitals.jsHeapUsedBytes / (1024 * 1024)).toFixed(1)} MB`);
      }
      lines.push(`- **Long Tasks:** ${snap.vitals.longTasks.length}`, '');
    }

    lines.push('## Detected Anomalies', '');
    if (active.length === 0) {
      lines.push('No active anomalies detected on this page.');
    } else {
      for (const a of active) {
        lines.push(
          `### [${a.severity.toUpperCase()}] ${a.title}${a.count > 1 ? ` (×${a.count})` : ''}`,
          `- **Rule:** \`${a.ruleId}\` | **Category:** ${a.category}`,
          `- **Description:** ${a.description}`,
          `- **Likely Cause:** ${a.likelyCause}`,
          `- **Suggested Fix:** ${a.suggestedFix}`
        );
        if (a.evidence.url) lines.push(`- **URL:** ${a.evidence.url}`);
        if (a.evidence.selector) lines.push(`- **Selector:** \`${a.evidence.selector}\``);
        if (a.evidence.correlatedSignals && a.evidence.correlatedSignals.length > 0) {
          lines.push(`- **Correlated Signals:** ${a.evidence.correlatedSignals.join(', ')}`);
        }
        if (a.evidence.resolvedStackTrace) {
          lines.push('', '**Resolved Stack Trace (Source Map):**', '```', a.evidence.resolvedStackTrace, '```');
        } else if (a.evidence.stackTrace) {
          lines.push('', '```', a.evidence.stackTrace, '```');
        }
        lines.push('');
      }
    }

    return lines.join('\n');
  }
}
