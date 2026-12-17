import {
  DEFAULT_RULE_THRESHOLDS,
  type BaselineComparison,
  type RuleThresholds
} from '../../../shared/types';
import type { AnomalyDraft } from './types';

const MIN_LATENCY_DELTA_MS = 300;
const MIN_BUNDLE_DELTA_BYTES = 250 * 1024; // 250 KB
const MIN_DOM_DELTA_NODES = 300;

export function evaluateBaselineRegressions(
  comparison: BaselineComparison | null,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS
): AnomalyDraft[] {
  if (!comparison) return [];
  const drafts: AnomalyDraft[] = [];

  const { baseline, current, deltas, routeKey } = comparison;

  // 1. Latency / LCP Regression
  const latencyDiffMs = current.avgRequestLatencyMs - baseline.avgRequestLatencyMs;
  if (
    deltas.latencyPct !== null &&
    deltas.latencyPct >= thresholds.regressionLatencyPct &&
    latencyDiffMs >= MIN_LATENCY_DELTA_MS
  ) {
    drafts.push({
      fingerprint: `regression-latency:${routeKey}`,
      ruleId: 'regression-latency',
      category: 'regression',
      severity: deltas.latencyPct >= thresholds.regressionLatencyPct * 2 ? 'high' : 'medium',
      title: `Latency Regression (+${Math.round(deltas.latencyPct)}% vs. baseline)`,
      description: `Average request latency on ${routeKey} rose from ${baseline.avgRequestLatencyMs}ms (baseline across ${baseline.visitCount} visits) to ${Math.round(
        current.avgRequestLatencyMs
      )}ms.`,
      likelyCause: 'A recent backend change, uncached API call, or extra waterfall round-trip slowed down this route.',
      suggestedFix: 'Compare slow endpoints in the Network tab against prior visits and check server query latency or CDN cache hit rates.',
      evidence: {
        url: routeKey,
        metricValue: Math.round(current.avgRequestLatencyMs),
        metricUnit: 'ms',
        extra: {
          baselineMs: baseline.avgRequestLatencyMs,
          deltaPct: Math.round(deltas.latencyPct)
        }
      }
    });
  }

  // 2. Bundle / Transfer Size Regression
  const bundleDiffBytes = current.totalTransferBytes - baseline.totalTransferBytes;
  if (
    deltas.bundlePct !== null &&
    deltas.bundlePct >= thresholds.regressionBundlePct &&
    bundleDiffBytes >= MIN_BUNDLE_DELTA_BYTES
  ) {
    const prevKb = Math.round(baseline.totalTransferBytes / 1024);
    const currKb = Math.round(current.totalTransferBytes / 1024);
    drafts.push({
      fingerprint: `regression-bundle-size:${routeKey}`,
      ruleId: 'regression-bundle-size',
      category: 'regression',
      severity: deltas.bundlePct >= thresholds.regressionBundlePct * 2 ? 'high' : 'medium',
      title: `Page Weight Regression (+${Math.round(deltas.bundlePct)}% vs. baseline)`,
      description: `Total transferred payload on ${routeKey} increased from ${prevKb.toLocaleString()} KB to ${currKb.toLocaleString()} KB (+${Math.round(
        bundleDiffBytes / 1024
      ).toLocaleString()} KB).`,
      likelyCause: 'A new heavy dependency, uncompressed media asset, or larger API response was added to this page.',
      suggestedFix: 'Sort Network requests by size to identify newly inflated JS bundles, images, or JSON responses and apply code-splitting or compression.',
      evidence: {
        url: routeKey,
        transferSizeBytes: current.totalTransferBytes,
        metricValue: currKb,
        metricUnit: 'KB',
        extra: {
          baselineKb: prevKb,
          deltaPct: Math.round(deltas.bundlePct)
        }
      }
    });
  }

  // 3. DOM Size Regression
  if (
    current.domNodeCount !== null &&
    deltas.domPct !== null &&
    deltas.domPct >= thresholds.regressionDomPct &&
    current.domNodeCount - baseline.domNodeCount >= MIN_DOM_DELTA_NODES
  ) {
    drafts.push({
      fingerprint: `regression-dom-size:${routeKey}`,
      ruleId: 'regression-dom-size',
      category: 'regression',
      severity: deltas.domPct >= thresholds.regressionDomPct * 2 ? 'high' : 'medium',
      title: `DOM Complexity Regression (+${Math.round(deltas.domPct)}% vs. baseline)`,
      description: `DOM node count on ${routeKey} grew from ${baseline.domNodeCount.toLocaleString()} to ${current.domNodeCount.toLocaleString()} nodes.`,
      likelyCause: 'Unvirtualized list expansion, leaked hidden modals/components, or deeper UI nesting compared to prior visits.',
      suggestedFix: 'Inspect large DOM subtrees and virtualize repeating items or unmount off-screen UI views.',
      evidence: {
        url: routeKey,
        metricValue: current.domNodeCount,
        metricUnit: 'nodes',
        extra: {
          baselineNodes: baseline.domNodeCount,
          deltaPct: Math.round(deltas.domPct)
        }
      }
    });
  }

  return drafts;
}
