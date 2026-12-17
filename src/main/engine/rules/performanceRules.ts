import {
  DEFAULT_RULE_THRESHOLDS,
  type RuleThresholds,
  type TelemetryEvent
} from '../../../shared/types';
import type { AnomalyDraft } from './types';

const HEAP_GROWTH_MIN_SAMPLES = 4;

export function evaluatePerformanceEvent(
  event: TelemetryEvent,
  heapHistory: Array<{ timestamp: number; usedBytes: number }>,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS
): AnomalyDraft[] {
  const drafts: AnomalyDraft[] = [];

  if (event.type === 'page_observer_cls' && event.cumulativeScore > thresholds.clsWarn) {
    const isPoor = event.cumulativeScore > Math.max(0.25, thresholds.clsWarn * 2.5);
    const primarySelector = event.selectors[0];
    drafts.push({
      fingerprint: 'perf-cls-spike',
      ruleId: 'perf-cls-spike',
      category: 'performance',
      severity: isPoor ? 'high' : 'medium',
      title: `Layout Shift Detected (CLS ${event.cumulativeScore.toFixed(3)})`,
      description: `Cumulative Layout Shift reached ${event.cumulativeScore.toFixed(3)} (threshold: ${thresholds.clsWarn}).${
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

  if (event.type === 'page_observer_lcp' && event.valueMs > thresholds.lcpWarnMs) {
    const isPoor = event.valueMs > thresholds.lcpWarnMs * 1.6;
    drafts.push({
      fingerprint: 'perf-lcp-slow',
      ruleId: 'perf-lcp-slow',
      category: 'performance',
      severity: isPoor ? 'high' : 'medium',
      title: `Slow Largest Contentful Paint (${(event.valueMs / 1000).toFixed(2)}s)`,
      description: `Main hero content took ${Math.round(event.valueMs)}ms to paint (threshold: ≤ ${thresholds.lcpWarnMs}ms).`,
      likelyCause: 'Render-blocking CSS/JS, slow server TTFB, or a late-discovered hero image without `fetchpriority="high"`.',
      suggestedFix: 'Preload the LCP asset with `fetchpriority="high"`, defer non-critical scripts, and eliminate render-blocking stylesheets.',
      evidence: {
        selector: event.selector,
        metricValue: Math.round(event.valueMs),
        metricUnit: 'ms'
      }
    });
  }

  if (event.type === 'page_observer_long_task' && event.durationMs > thresholds.longTaskWarnMs) {
    const isHigh = event.durationMs > thresholds.longTaskWarnMs * 2.5;
    drafts.push({
      fingerprint: `perf-long-task:${event.name}`,
      ruleId: 'perf-long-task',
      category: 'performance',
      severity: isHigh ? 'high' : 'medium',
      title: `Main-Thread Long Task (${Math.round(event.durationMs)}ms)`,
      description: `JavaScript execution blocked the main thread for ${Math.round(event.durationMs)}ms (threshold: ${thresholds.longTaskWarnMs}ms), degrading INP.`,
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
    if (event.domNodeCount > thresholds.domBloatWarn) {
      const isHigh = event.domNodeCount > thresholds.domBloatWarn * 2;
      drafts.push({
        fingerprint: 'perf-dom-bloat',
        ruleId: 'perf-dom-bloat',
        category: 'performance',
        severity: isHigh ? 'high' : 'medium',
        title: `Excessive DOM Size (${event.domNodeCount.toLocaleString()} nodes)`,
        description: `The page currently holds ${event.domNodeCount.toLocaleString()} DOM nodes (threshold: ≤ ${thresholds.domBloatWarn.toLocaleString()}).`,
        likelyCause: 'Large unvirtualized lists/tables, deeply nested wrapper elements, or detached UI trees remaining in the document.',
        suggestedFix: 'Virtualize long lists, apply `content-visibility: auto` to off-screen sections, and prune redundant wrapper nodes.',
        evidence: {
          metricValue: event.domNodeCount,
          metricUnit: 'nodes'
        }
      });
    }

    const heapDeltaBytes = thresholds.heapGrowthDeltaMb * 1024 * 1024;
    if (heapHistory.length >= HEAP_GROWTH_MIN_SAMPLES) {
      const recent = heapHistory.slice(-HEAP_GROWTH_MIN_SAMPLES);
      let strictlyIncreasing = true;
      for (let i = 1; i < recent.length; i += 1) {
        if (recent[i].usedBytes <= recent[i - 1].usedBytes) {
          strictlyIncreasing = false;
          break;
        }
      }
      const delta = recent[recent.length - 1].usedBytes - recent[0].usedBytes;
      if (strictlyIncreasing && delta >= heapDeltaBytes) {
        const deltaMb = (delta / (1024 * 1024)).toFixed(1);
        const currentMb = (recent[recent.length - 1].usedBytes / (1024 * 1024)).toFixed(1);
        drafts.push({
          fingerprint: 'perf-heap-growth',
          ruleId: 'perf-heap-growth',
          category: 'performance',
          severity: 'medium',
          title: `Sustained JS Heap Growth (+${deltaMb} MB)`,
          description: `JS heap grew monotonically across ${recent.length} consecutive samples to ${currentMb} MB (threshold: +${thresholds.heapGrowthDeltaMb} MB).`,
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
