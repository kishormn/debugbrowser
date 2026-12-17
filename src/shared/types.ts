export type AnomalySeverity = 'critical' | 'high' | 'medium' | 'low' | 'info';

export type AnomalyCategory =
  | 'runtime'
  | 'network'
  | 'performance'
  | 'security'
  | 'assets'
  | 'accessibility'
  | 'regression';

export type RightPanelTab =
  | 'anomalies'
  | 'console'
  | 'network'
  | 'vitals'
  | 'settings'
  | 'devtools';

export interface RuleThresholds {
  slowRequestMs: number;
  slowTtfbMs: number;
  largePayloadKb: number;
  duplicateBurstCount: number;
  clsWarn: number;
  lcpWarnMs: number;
  longTaskWarnMs: number;
  domBloatWarn: number;
  heapGrowthDeltaMb: number;
  regressionLatencyPct: number;
  regressionBundlePct: number;
  regressionDomPct: number;
}

export const DEFAULT_RULE_THRESHOLDS: RuleThresholds = {
  slowRequestMs: 1500,
  slowTtfbMs: 800,
  largePayloadKb: 1024,
  duplicateBurstCount: 3,
  clsWarn: 0.1,
  lcpWarnMs: 2500,
  longTaskWarnMs: 100,
  domBloatWarn: 1500,
  heapGrowthDeltaMb: 15,
  regressionLatencyPct: 40,
  regressionBundlePct: 25,
  regressionDomPct: 30
};

export interface DebugBrowserSettings {
  thresholds: RuleThresholds;
  globalMutedRules: string[];
  mutedRulesByDomain: Record<string, string[]>;
}

export interface RouteBaseline {
  routeKey: string;
  visitCount: number;
  lastVisitedAt: number;
  avgRequestLatencyMs: number;
  totalTransferBytes: number;
  domNodeCount: number;
  lcpMs: number | null;
}

export interface BaselineComparison {
  routeKey: string;
  visitCount: number;
  baseline: RouteBaseline;
  current: {
    avgRequestLatencyMs: number;
    totalTransferBytes: number;
    domNodeCount: number | null;
    lcpMs: number | null;
  };
  deltas: {
    latencyPct: number | null;
    bundlePct: number | null;
    domPct: number | null;
    lcpPct: number | null;
  };
}

export interface ResolvedSourceFrame {
  rawFrame: string;
  originalSource: string;
  originalLine: number;
  originalColumn: number;
  originalName?: string;
  snippet?: string;
}

export interface AnomalyEvidence {
  url?: string;
  method?: string;
  status?: number;
  durationMs?: number;
  ttfbMs?: number;
  transferSizeBytes?: number;
  stackTrace?: string;
  resolvedStackTrace?: string;
  sourceSnippet?: string;
  selector?: string;
  metricValue?: number;
  metricUnit?: string;
  errorText?: string;
  sourceLocation?: string;
  correlatedSignals?: string[];
  extra?: Record<string, string | number | boolean>;
}

export interface Anomaly {
  id: string;
  fingerprint: string;
  ruleId: string;
  category: AnomalyCategory;
  severity: AnomalySeverity;
  title: string;
  description: string;
  likelyCause: string;
  suggestedFix: string;
  count: number;
  firstSeenAt: number;
  lastSeenAt: number;
  evidence: AnomalyEvidence;
  dismissed?: boolean;
}

export interface ConsoleEntry {
  id: string;
  level: 'error' | 'warning' | 'info' | 'log' | 'debug';
  text: string;
  timestamp: number;
  source?: string;
  url?: string;
  lineNumber?: number;
  stackTrace?: string;
  resolvedStackTrace?: string;
  anomalyId?: string;
}

export interface NetworkEntry {
  requestId: string;
  url: string;
  method: string;
  resourceType: string;
  status?: number;
  statusText?: string;
  failed?: boolean;
  errorText?: string;
  blockedReason?: string;
  corsError?: string;
  mimeType?: string;
  requestHeaders?: Record<string, string>;
  responseHeaders?: Record<string, string>;
  postData?: string;
  startTime: number;
  responseTime?: number;
  endTime?: number;
  ttfbMs?: number;
  durationMs?: number;
  encodedDataLength?: number;
  mixedContent?: boolean;
  anomalyIds: string[];
}

export interface NetworkBodyResult {
  requestId: string;
  body: string;
  base64Encoded: boolean;
  truncated?: boolean;
  error?: string;
}

export interface LongTaskRecord {
  id: string;
  durationMs: number;
  startTime: number;
  name: string;
  timestamp: number;
}

export interface VitalSnapshot {
  lcpMs: number | null;
  lcpSelector: string | null;
  clsScore: number;
  clsSelectors: string[];
  longTasks: LongTaskRecord[];
  domNodeCount: number | null;
  jsHeapUsedBytes: number | null;
  jsHeapHistory: Array<{ timestamp: number; usedBytes: number }>;
  layoutCount: number | null;
}

export interface HealthSummary {
  score: number;
  grade: 'A' | 'B' | 'C' | 'D' | 'F';
  countsBySeverity: Record<AnomalySeverity, number>;
  countsByCategory: Record<AnomalyCategory, number>;
  totalActive: number;
}

export interface TabInfo {
  id: string;
  title: string;
  url: string;
  isLoading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  healthScore: number;
  criticalCount: number;
  activeAnomalyCount: number;
}

export interface TabTelemetrySnapshot {
  tabId: string;
  url: string;
  domain: string;
  anomalies: Anomaly[];
  consoleEntries: ConsoleEntry[];
  networkEntries: NetworkEntry[];
  vitals: VitalSnapshot;
  health: HealthSummary;
  mutedRules: string[];
  baselineComparison: BaselineComparison | null;
}

export interface RectBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface BrowserStatePayload {
  tabs: TabInfo[];
  activeTabId: string | null;
  playgroundUrl: string;
  nativeDevToolsOpen: boolean;
}

// Normalized telemetry events ingested by the AnomalyEngine
export type TelemetryEvent =
  | {
      type: 'runtime_exception';
      timestamp: number;
      message: string;
      stackTrace?: string;
      resolvedStackTrace?: string;
      sourceSnippet?: string;
      url?: string;
      lineNumber?: number;
      isUnhandledRejection?: boolean;
    }
  | {
      type: 'console_message';
      timestamp: number;
      level: 'error' | 'warning' | 'info' | 'log' | 'debug';
      text: string;
      url?: string;
      lineNumber?: number;
      stackTrace?: string;
      resolvedStackTrace?: string;
    }
  | {
      type: 'browser_log';
      timestamp: number;
      source: string;
      level: 'verbose' | 'info' | 'warning' | 'error';
      text: string;
      url?: string;
      lineNumber?: number;
      networkRequestId?: string;
    }
  | {
      type: 'network_request_start';
      timestamp: number;
      requestId: string;
      url: string;
      method: string;
      resourceType: string;
      pageUrl: string;
      requestHeaders?: Record<string, string>;
      postData?: string;
    }
  | {
      type: 'network_response';
      timestamp: number;
      requestId: string;
      url: string;
      method: string;
      resourceType: string;
      status: number;
      statusText: string;
      mimeType?: string;
      responseHeaders?: Record<string, string>;
      ttfbMs?: number;
      pageUrl: string;
    }
  | {
      type: 'network_finished';
      timestamp: number;
      requestId: string;
      url: string;
      method: string;
      resourceType: string;
      durationMs: number;
      encodedDataLength: number;
    }
  | {
      type: 'network_failed';
      timestamp: number;
      requestId: string;
      url: string;
      method: string;
      resourceType: string;
      errorText: string;
      blockedReason?: string;
      corsError?: string;
      canceled?: boolean;
    }
  | {
      type: 'perf_metrics';
      timestamp: number;
      domNodeCount: number;
      jsHeapUsedBytes: number;
      layoutCount: number;
    }
  | {
      type: 'page_observer_cls';
      timestamp: number;
      value: number;
      cumulativeScore: number;
      selectors: string[];
    }
  | {
      type: 'page_observer_lcp';
      timestamp: number;
      valueMs: number;
      selector?: string;
    }
  | {
      type: 'page_observer_long_task';
      timestamp: number;
      durationMs: number;
      startTime: number;
      name: string;
    }
  | {
      type: 'page_observer_broken_image';
      timestamp: number;
      src: string;
      selector: string;
    }
  | {
      type: 'page_observer_a11y';
      timestamp: number;
      issueType: 'missing-alt' | 'unlabeled-control' | 'missing-title' | 'missing-lang' | 'duplicate-id';
      selector?: string;
      detail: string;
    };

export interface DebugBrowserAPI {
  // Tab & navigation commands
  getInitialState: () => Promise<BrowserStatePayload>;
  getTabTelemetry: (tabId: string) => Promise<TabTelemetrySnapshot | null>;
  createTab: (url?: string) => Promise<TabInfo>;
  closeTab: (tabId: string) => Promise<void>;
  switchTab: (tabId: string) => Promise<void>;
  navigate: (tabId: string, url: string) => Promise<void>;
  goBack: (tabId: string) => Promise<void>;
  goForward: (tabId: string) => Promise<void>;
  reload: (tabId: string) => Promise<void>;
  openPlayground: () => Promise<void>;

  // Layout & Native DevTools
  updateViewportBounds: (bounds: RectBounds) => void;
  setNativeDevToolsVisible: (visible: boolean, bounds?: RectBounds) => Promise<void>;

  // Diagnostics & Network inspection
  highlightElement: (tabId: string, selector: string) => Promise<boolean>;
  dismissAnomaly: (tabId: string, anomalyId: string) => Promise<void>;
  toggleMuteRule: (tabId: string, ruleId: string, scope?: 'domain' | 'global') => Promise<void>;
  clearTelemetry: (tabId: string) => Promise<void>;
  getNetworkBody: (tabId: string, requestId: string) => Promise<NetworkBodyResult>;
  exportReport: (
    tabId: string,
    format: 'markdown' | 'json' | 'har'
  ) => Promise<{ saved: boolean; path?: string; content: string }>;

  // Persistent Settings & Baselines
  getSettings: () => Promise<DebugBrowserSettings>;
  updateThresholds: (patch: Partial<RuleThresholds>) => Promise<DebugBrowserSettings>;
  resetSettings: () => Promise<DebugBrowserSettings>;
  removeMutedRule: (ruleId: string, domain?: string) => Promise<DebugBrowserSettings>;
  resetRouteBaseline: (routeKey: string) => Promise<void>;

  // Subscriptions
  onBrowserState: (callback: (state: BrowserStatePayload) => void) => () => void;
  onTelemetryUpdate: (callback: (snapshot: TabTelemetrySnapshot) => void) => () => void;
  onSettingsChanged: (callback: (settings: DebugBrowserSettings) => void) => () => void;
  onShortcutTogglePanel: (callback: () => void) => () => void;
}
