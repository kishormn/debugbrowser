import type {
  Anomaly,
  AnomalySeverity,
  ConsoleEntry,
  NetworkEntry,
  TabTelemetrySnapshot,
  TelemetryEvent,
  VitalSnapshot
} from '../../shared/types';
import { computeHealthSummary } from './healthScore';
import { evaluateDomA11yEvent } from './rules/domA11yRules';
import {
  createDuplicateBurstDraft,
  evaluateNetworkEvent,
  NETWORK_THRESHOLDS
} from './rules/networkRules';
import { evaluatePerformanceEvent } from './rules/performanceRules';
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

export class AnomalyEngine {
  private readonly tabId: string;
  private pageUrl = '';
  private idSeq = 0;

  private anomaliesByFingerprint = new Map<string, Anomaly>();
  private dismissedIds = new Set<string>();
  private mutedRules = new Set<string>();

  private consoleEntries: ConsoleEntry[] = [];
  private networkMap = new Map<string, NetworkEntry>();
  private networkOrder: string[] = [];

  private vitals: VitalSnapshot = this.createEmptyVitals();

  // Sliding windows for correlation & burst detection
  private recentCorsAnomalies: Array<{ fingerprint: string; url: string; timestamp: number }> = [];
  private recentRequestTimestamps = new Map<string, number[]>();
  private recentConsoleErrorTimestamps = new Map<string, number[]>();

  constructor(tabId: string) {
    this.tabId = tabId;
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

  public setPageUrl(url: string): void {
    this.pageUrl = url;
  }

  public resetForNavigation(newUrl: string): void {
    this.pageUrl = newUrl;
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

  public dismissAnomaly(anomalyId: string): void {
    this.dismissedIds.add(anomalyId);
    for (const anomaly of this.anomaliesByFingerprint.values()) {
      if (anomaly.id === anomalyId) {
        anomaly.dismissed = true;
      }
    }
  }

  public toggleMuteRule(ruleId: string): void {
    if (this.mutedRules.has(ruleId)) {
      this.mutedRules.delete(ruleId);
    } else {
      this.mutedRules.add(ruleId);
    }
  }

  public ingest(event: TelemetryEvent): Anomaly[] {
    const affected: Anomaly[] = [];

    // 1. Update live telemetry stores first
    this.recordTelemetryState(event);

    // 2. Check cross-domain CORS correlation before creating standalone runtime/log alerts
    if (this.tryCorrelateCorsSignal(event)) {
      return affected;
    }

    // 3. Evaluate deterministic rule suites
    const drafts: AnomalyDraft[] = [];

    const runtimeDraft = evaluateRuntimeEvent(event);
    if (runtimeDraft) drafts.push(runtimeDraft);

    drafts.push(...evaluateNetworkEvent(event));

    const securityDraft = evaluateSecurityEvent(event);
    if (securityDraft) drafts.push(securityDraft);

    drafts.push(...evaluatePerformanceEvent(event, this.vitals.jsHeapHistory));

    const domDraft = evaluateDomA11yEvent(event);
    if (domDraft) drafts.push(domDraft);

    // 4. Stateful duplicate-request burst detection
    if (event.type === 'network_request_start') {
      const burstDraft = this.checkDuplicateRequestBurst(event);
      if (burstDraft) drafts.push(burstDraft);
    }

    // 5. Upsert drafts with deduplication & storm escalation
    for (const draft of drafts) {
      const anomaly = this.upsertAnomaly(draft, event.timestamp);
      affected.push(anomaly);

      // Link console / network entries to anomaly IDs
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

    // 6. Check console error storm escalation
    if (event.type === 'console_message' && event.level === 'error' && affected.length > 0) {
      this.checkConsoleStormEscalation(affected[0], event.timestamp);
    }

    return affected;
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
          stackTrace: event.stackTrace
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
          stackTrace: event.stackTrace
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
        // Attach to recent CORS anomaly if matching or latest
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

        // Otherwise create a CORS anomaly directly from the browser log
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

    // Correlate `TypeError: Failed to fetch` unhandled rejection right after a CORS block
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
    event: Extract<TelemetryEvent, { type: 'network_request_start' }>
  ): AnomalyDraft | null {
    if (event.resourceType !== 'Fetch' && event.resourceType !== 'XHR') {
      return null;
    }
    const key = `${event.method}:${event.url}`;
    const timestamps = (this.recentRequestTimestamps.get(key) ?? []).filter(
      (ts) => event.timestamp - ts <= NETWORK_THRESHOLDS.DUPLICATE_WINDOW_MS
    );
    timestamps.push(event.timestamp);
    this.recentRequestTimestamps.set(key, timestamps);

    if (timestamps.length >= NETWORK_THRESHOLDS.DUPLICATE_MIN_COUNT) {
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
      // Escalate severity if new draft is more severe
      if (SEVERITY_RANK[draft.severity] > SEVERITY_RANK[existing.severity]) {
        existing.severity = draft.severity;
      }
      // Refresh latest metric/description for dynamic metrics (CLS, DOM size, burst count)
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

    const health = computeHealthSummary(anomalies, this.mutedRules);

    return {
      tabId: this.tabId,
      url: this.pageUrl,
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
      mutedRules: Array.from(this.mutedRules)
    };
  }

  public formatMarkdownReport(): string {
    const snap = this.getSnapshot();
    const active = snap.anomalies.filter(
      (a) => !a.dismissed && !this.mutedRules.has(a.ruleId)
    );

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
        if (a.evidence.stackTrace) {
          lines.push('', '```', a.evidence.stackTrace, '```');
        }
        lines.push('');
      }
    }

    return lines.join('\n');
  }
}
