import { describe, expect, it } from 'vitest';
import { AnomalyEngine } from '../../src/main/engine/anomalyEngine';

describe('AnomalyEngine deterministic detectors', () => {
  it('starts healthy with score 100 and grade A', () => {
    const engine = new AnomalyEngine('tab-1');
    const snap = engine.getSnapshot();
    expect(snap.health.score).toBe(100);
    expect(snap.health.grade).toBe('A');
    expect(snap.anomalies).toHaveLength(0);
  });

  it('detects uncaught runtime exceptions and deduplicates repeats', () => {
    const engine = new AnomalyEngine('tab-1');
    engine.ingest({
      type: 'runtime_exception',
      timestamp: 1000,
      message: "TypeError: Cannot read properties of undefined (reading 'profile')",
      url: 'https://app.example.com/main.js',
      lineNumber: 42,
      stackTrace: '    at renderUser (https://app.example.com/main.js:42:12)'
    });
    engine.ingest({
      type: 'runtime_exception',
      timestamp: 1200,
      message: "TypeError: Cannot read properties of undefined (reading 'profile')",
      url: 'https://app.example.com/main.js',
      lineNumber: 42
    });

    const snap = engine.getSnapshot();
    expect(snap.anomalies).toHaveLength(1);
    expect(snap.anomalies[0].ruleId).toBe('runtime-uncaught-exception');
    expect(snap.anomalies[0].severity).toBe('critical');
    expect(snap.anomalies[0].count).toBe(2);
    expect(snap.anomalies[0].suggestedFix).toContain('optional chaining');
    expect(snap.health.score).toBeLessThan(85);
  });

  it('escalates console error storms to critical severity', () => {
    const engine = new AnomalyEngine('tab-1');
    for (let i = 0; i < 6; i += 1) {
      engine.ingest({
        type: 'console_message',
        timestamp: 2000 + i * 100,
        level: 'error',
        text: 'Layout loop failed: NaN width'
      });
    }

    const snap = engine.getSnapshot();
    expect(snap.anomalies).toHaveLength(1);
    expect(snap.anomalies[0].ruleId).toBe('runtime-console-error');
    expect(snap.anomalies[0].severity).toBe('critical');
    expect(snap.anomalies[0].title).toContain('[Storm]');
    expect(snap.anomalies[0].count).toBe(6);
  });

  it('flags 5xx, 4xx, slow requests, oversized payloads, and duplicate bursts', () => {
    const engine = new AnomalyEngine('tab-1');
    engine.setPageUrl('https://shop.example.com');

    // 500 response
    engine.ingest({
      type: 'network_response',
      timestamp: 1000,
      requestId: 'req-500',
      url: 'https://shop.example.com/api/checkout',
      method: 'POST',
      resourceType: 'Fetch',
      status: 500,
      statusText: 'Internal Server Error',
      pageUrl: 'https://shop.example.com'
    });

    // 404 response
    engine.ingest({
      type: 'network_response',
      timestamp: 1100,
      requestId: 'req-404',
      url: 'https://shop.example.com/api/missing',
      method: 'GET',
      resourceType: 'Fetch',
      status: 404,
      statusText: 'Not Found',
      pageUrl: 'https://shop.example.com'
    });

    // Slow & oversized payload
    engine.ingest({
      type: 'network_finished',
      timestamp: 3000,
      requestId: 'req-big',
      url: 'https://shop.example.com/assets/bundle.js',
      method: 'GET',
      resourceType: 'Script',
      durationMs: 2200,
      encodedDataLength: 1_500_000
    });

    // Duplicate burst (3 identical fetches within 2s)
    for (let i = 0; i < 3; i += 1) {
      engine.ingest({
        type: 'network_request_start',
        timestamp: 4000 + i * 200,
        requestId: `dup-${i}`,
        url: 'https://shop.example.com/api/items',
        method: 'GET',
        resourceType: 'Fetch',
        pageUrl: 'https://shop.example.com'
      });
    }

    const rules = new Set(engine.getSnapshot().anomalies.map((a) => a.ruleId));
    expect(rules.has('network-5xx')).toBe(true);
    expect(rules.has('network-4xx')).toBe(true);
    expect(rules.has('network-slow-request')).toBe(true);
    expect(rules.has('network-large-payload')).toBe(true);
    expect(rules.has('network-duplicate-burst')).toBe(true);
  });

  it('flags mixed content and CSP security violations', () => {
    const engine = new AnomalyEngine('tab-1');
    engine.ingest({
      type: 'network_request_start',
      timestamp: 1000,
      requestId: 'req-mixed',
      url: 'http://cdn.insecure.example/widget.js',
      method: 'GET',
      resourceType: 'Script',
      pageUrl: 'https://secure.example.com/dashboard'
    });
    engine.ingest({
      type: 'browser_log',
      timestamp: 1100,
      source: 'security',
      level: 'error',
      text: "Refused to execute inline script because it violates the following Content Security Policy directive: \"script-src 'self'\""
    });

    const rules = new Set(engine.getSnapshot().anomalies.map((a) => a.ruleId));
    expect(rules.has('security-mixed-content')).toBe(true);
    expect(rules.has('security-csp-violation')).toBe(true);
  });

  it('flags CLS, LCP, Long Tasks, DOM bloat, and sustained JS heap growth', () => {
    const engine = new AnomalyEngine('tab-1');

    engine.ingest({
      type: 'page_observer_cls',
      timestamp: 1000,
      value: 0.28,
      cumulativeScore: 0.28,
      selectors: ['#late-banner']
    });
    engine.ingest({
      type: 'page_observer_lcp',
      timestamp: 1100,
      valueMs: 3600,
      selector: 'img.hero'
    });
    engine.ingest({
      type: 'page_observer_long_task',
      timestamp: 1200,
      durationMs: 210,
      startTime: 1000,
      name: 'self'
    });

    // 4 consecutive growing heap samples (+24 MB total) + DOM bloat
    const mb = 1024 * 1024;
    for (let i = 0; i < 4; i += 1) {
      engine.ingest({
        type: 'perf_metrics',
        timestamp: 2000 + i * 3000,
        domNodeCount: 2200,
        jsHeapUsedBytes: (30 + i * 8) * mb,
        layoutCount: 15
      });
    }

    const rules = new Set(engine.getSnapshot().anomalies.map((a) => a.ruleId));
    expect(rules.has('perf-cls-spike')).toBe(true);
    expect(rules.has('perf-lcp-slow')).toBe(true);
    expect(rules.has('perf-long-task')).toBe(true);
    expect(rules.has('perf-dom-bloat')).toBe(true);
    expect(rules.has('perf-heap-growth')).toBe(true);
  });

  it('flags broken images and accessibility issues, and respects dismiss/mute', () => {
    const engine = new AnomalyEngine('tab-1');
    engine.ingest({
      type: 'page_observer_broken_image',
      timestamp: 1000,
      src: '/missing.png',
      selector: '#broken-img'
    });
    engine.ingest({
      type: 'page_observer_a11y',
      timestamp: 1050,
      issueType: 'missing-alt',
      selector: '#broken-img',
      detail: 'Image #broken-img is missing an alt attribute.'
    });
    engine.ingest({
      type: 'page_observer_a11y',
      timestamp: 1060,
      issueType: 'unlabeled-control',
      selector: '#icon-btn',
      detail: 'Interactive <button> (#icon-btn) has no accessible name.'
    });

    const before = engine.getSnapshot();
    expect(before.health.totalActive).toBe(3);

    // Dismiss one anomaly and mute one rule
    engine.dismissAnomaly(before.anomalies[0].id);
    engine.toggleMuteRule('a11y-missing-alt');

    const after = engine.getSnapshot();
    expect(after.health.totalActive).toBe(1);
    expect(after.health.score).toBeGreaterThan(before.health.score);
  });

  it('generates a Markdown report summarizing health score and anomalies', () => {
    const engine = new AnomalyEngine('tab-1');
    engine.setPageUrl('https://demo.example.com');
    engine.ingest({
      type: 'runtime_exception',
      timestamp: 1000,
      message: 'ReferenceError: foo is not defined'
    });

    const report = engine.formatMarkdownReport();
    expect(report).toContain('# DebugBrowser Diagnostic Report');
    expect(report).toContain('https://demo.example.com');
    expect(report).toContain('ReferenceError: foo is not defined');
    expect(report).toContain('Suggested Fix');
  });
});
