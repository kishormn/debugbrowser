import type { TelemetryEvent } from '../../../shared/types';
import type { AnomalyDraft } from './types';

export const PERF_THRESHOLDS = {
  CLS_WARN: 0.1,
  CLS_POOR: 0.25,
  LCP_WARN_MS: 2500,
  LCP_POOR_MS: 4000,
  LONG_TASK_WARN_MS: 100,
  LONG_TASK_HIGH_MS: 250,
  DOM_BLOAT_WARN: 1500,
  DOM_BLOAT_HIGH: 3000,
  HEAP_GROWTH_MIN_SAMPLES: 4,
  HEAP_GROWTH_DELTA_BYTES: 15 * 1024 * 1024 // 15 MB monotonic climb
} as const;

export function evaluatePerformanceEvent(
  event: TelemetryEvent,
  heapHistory: Array<{ timestamp: number; usedBytes: number }>
): AnomalyDraft[] {
  const drafts: AnomalyDraft[] = [];

  if (event.type === 'page_observer_cls' && event.cumulativeScore > PERF_THRESHOLDS.CLS_WARN) {
    const isPoor = event.cumulativeScore > PERF_THRESHOLDS.CLS_POOR;
    const primarySelector = event.selectors[0];
    drafts.push({
      fingerprint: 'perf-cls-spike',
      ruleId: 'perf-cls-spike',
      category: 'performance',
      severity: isPoor ? 'high' : 'medium',
      title: `Layout Shift Detected (CLS ${event.cumulativeScore.toFixed(3)})`,
      description: `Cumulative Layout Shift reached ${event.cumulativeScore.toFixed(3)} (threshold: ${PERF_THRESHOLDS.CLS_WARN}).${
        primarySelector ? ` Shifted element: ${primarySelector}` : ''
      }`,
      likelyCause: 'Images, ads, banners, or async content were inserted without reserved width/height dimensions, pushing surrounding content down.',
      suggestedFix: 'Set explicit `width`/`height` or CSS `aspect-ratio` on media/async containers, and avoid inserting dynamic banners above existing content.',
      evidence: {
        selector: primarySelector,
        metricValue: Number(event.cumulativeScore.toFixed(3)),
        metricUnit: 'CLS',
        extra: event.selectors.length > 0 ? { shiftedElements: event.selectors.join(', ') } : undefined
      }
    });
  }

  if (event.type === 'page_observer_lcp' && event.valueMs > PERF_THRESHOLDS.LCP_WARN_MS) {
    const isPoor = event.valueMs > PERF_THRESHOLDS.LCP_POOR_MS;
    drafts.push({
      fingerprint: 'perf-lcp-slow',
      ruleId: 'perf-lcp-slow',
      category: 'performance',
      severity: isPoor ? 'high' : 'medium',
      title: `Slow Largest Contentful Paint (${(event.valueMs / 1000).toFixed(2)}s)`,
      description: `Main hero content took ${Math.round(event.valueMs)}ms to paint (target: ≤ 2500ms).`,
      likelyCause: 'Render-blocking CSS/JS, slow server TTFB, or a late-discovered hero image without `fetchpriority="high"`.',
      suggestedFix: 'Preload the LCP asset with `fetchpriority="high"`, defer non-critical scripts, and eliminate render-blocking stylesheets.',
      evidence: {
        selector: event.selector,
        metricValue: Math.round(event.valueMs),
        metricUnit: 'ms'
      }
    });
  }

  if (event.type === 'page_observer_long_task' && event.durationMs > PERF_THRESHOLDS.LONG_TASK_WARN_MS) {
    const isHigh = event.durationMs > PERF_THRESHOLDS.LONG_TASK_HIGH_MS;
    drafts.push({
      fingerprint: `perf-long-task:${event.name}`,
      ruleId: 'perf-long-task',
      category: 'performance',
      severity: isHigh ? 'high' : 'medium',
      title: `Main-Thread Long Task (${Math.round(event.durationMs)}ms)`,
      description: `JavaScript execution blocked the main thread for ${Math.round(event.durationMs)}ms, degrading input responsiveness (INP).`,
      likelyCause: 'Heavy synchronous JS computation, large JSON parsing, or expensive DOM layout thrashing in a single frame.',
      suggestedFix: 'Break up work with `scheduler.yield()` or `requestIdleCallback`, offload heavy logic to Web Workers, and avoid forced synchronous layouts.',
      evidence: {
        metricValue: Math.round(event.durationMs),
        metricUnit: 'ms',
        extra: { taskName: event.name }
      }
    });
  }

  if (event.type === 'perf_metrics') {
    if (event.domNodeCount > PERF_THRESHOLDS.DOM_BLOAT_WARN) {
      const isHigh = event.domNodeCount > PERF_THRESHOLDS.DOM_BLOAT_HIGH;
      drafts.push({
        fingerprint: 'perf-dom-bloat',
        ruleId: 'perf-dom-bloat',
        category: 'performance',
        severity: isHigh ? 'high' : 'medium',
        title: `Excessive DOM Size (${event.domNodeCount.toLocaleString()} nodes)`,
        description: `The page currently holds ${event.domNodeCount.toLocaleString()} DOM nodes (recommended ≤ 1,500).`,
        likelyCause: 'Large unvirtualized lists/tables, deeply nested wrapper elements, or detached UI trees remaining in the document.',
        suggestedFix: 'Virtualize long lists, apply `content-visibility: auto` to off-screen sections, and prune redundant wrapper nodes.',
        evidence: {
          metricValue: event.domNodeCount,
          metricUnit: 'nodes'
        }
      });
    }

    if (heapHistory.length >= PERF_THRESHOLDS.HEAP_GROWTH_MIN_SAMPLES) {
      const recent = heapHistory.slice(-PERF_THRESHOLDS.HEAP_GROWTH_MIN_SAMPLES);
      let strictlyIncreasing = true;
      for (let i = 1; i < recent.length; i += 1) {
        if (recent[i].usedBytes <= recent[i - 1].usedBytes) {
          strictlyIncreasing = false;
          break;
        }
      }
      const delta = recent[recent.length - 1].usedBytes - recent[0].usedBytes;
      if (strictlyIncreasing && delta >= PERF_THRESHOLDS.HEAP_GROWTH_DELTA_BYTES) {
        const deltaMb = (delta / (1024 * 1024)).toFixed(1);
        const currentMb = (recent[recent.length - 1].usedBytes / (1024 * 1024)).toFixed(1);
        drafts.push({
          fingerprint: 'perf-heap-growth',
          ruleId: 'perf-heap-growth',
          category: 'performance',
          severity: 'medium',
          title: `Sustained JS Heap Growth (+${deltaMb} MB)`,
          description: `JS heap grew monotonically across ${recent.length} consecutive samples to ${currentMb} MB.`,
          likelyCause: 'Potential memory leak from uncleaned event listeners, growing caches/arrays, or retained detached DOM nodes.',
          suggestedFix: 'Verify timers, listeners, and subscriptions are cleaned up on unmount, and inspect allocations in Native DevTools Memory tab.',
          evidence: {
            metricValue: Number(currentMb),
            metricUnit: 'MB'
          }
        });
      }
    }
  }

  return drafts;
}
