import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import { AnomalyEngine } from '../../src/main/engine/anomalyEngine';
import { buildHarJson } from '../../src/main/engine/harExporter';
import { BaselineStore } from '../../src/main/persistence/baselineStore';
import { SettingsStore } from '../../src/main/persistence/settingsStore';
import { SourceMapResolver } from '../../src/main/telemetry/sourceMapResolver';

const tempDirs: string[] = [];

function createTempFile(filename: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'debugbrowser-test-'));
  tempDirs.push(dir);
  return path.join(dir, filename);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Phase 2: Persisted settings, custom thresholds & per-domain muting', () => {
  it('persists thresholds and domain-scoped muted rules across restarts', () => {
    const file = createTempFile('settings.json');
    const storeA = new SettingsStore(file);
    storeA.updateThresholds({ slowRequestMs: 3000, largePayloadKb: 100 });
    storeA.toggleMutedRule('a11y-missing-alt', 'staging.example.com');
    storeA.toggleMutedRule('a11y-document-meta'); // global

    // Reload from disk in a fresh SettingsStore instance
    const storeB = new SettingsStore(file);
    expect(storeB.getThresholds().slowRequestMs).toBe(3000);
    expect(storeB.getThresholds().largePayloadKb).toBe(100);
    expect(storeB.getEffectiveMutedRules('staging.example.com')).toEqual(
      expect.arrayContaining(['a11y-missing-alt', 'a11y-document-meta'])
    );
    expect(storeB.getEffectiveMutedRules('other.example.com')).toEqual(['a11y-document-meta']);

    // Verify AnomalyEngine honors custom thresholds
    const engine = new AnomalyEngine('tab-p2', { settingsStore: storeB });
    engine.setPageUrl('https://staging.example.com/page');

    // 2200ms is below custom 3000ms threshold, but 150 KB exceeds custom 100 KB threshold
    engine.ingest({
      type: 'network_finished',
      timestamp: 2000,
      requestId: 'req-1',
      url: 'https://staging.example.com/app.js',
      method: 'GET',
      resourceType: 'Script',
      durationMs: 2200,
      encodedDataLength: 150 * 1024
    });

    const rules = engine.getSnapshot().anomalies.map((a) => a.ruleId);
    expect(rules).not.toContain('network-slow-request');
    expect(rules).toContain('network-large-payload');
  });
});

describe('Phase 2: Cross-visit baseline regression detection', () => {
  it('detects latency, bundle weight, and DOM size regressions vs. prior visit baseline', () => {
    const baselineFile = createTempFile('baselines.json');
    const baselineStore = new BaselineStore(baselineFile);
    const engine = new AnomalyEngine('tab-base', { baselineStore });

    // Visit 1: healthy baseline
    engine.resetForNavigation('https://app.example.com/dashboard');
    engine.ingest({
      type: 'network_request_start',
      timestamp: 1000,
      requestId: 'v1-req',
      url: 'https://app.example.com/api/summary',
      method: 'GET',
      resourceType: 'Fetch',
      pageUrl: 'https://app.example.com/dashboard'
    });
    engine.ingest({
      type: 'network_finished',
      timestamp: 1200,
      requestId: 'v1-req',
      url: 'https://app.example.com/api/summary',
      method: 'GET',
      resourceType: 'Fetch',
      durationMs: 200,
      encodedDataLength: 200 * 1024
    });
    engine.ingest({
      type: 'perf_metrics',
      timestamp: 1500,
      domNodeCount: 500,
      jsHeapUsedBytes: 20 * 1024 * 1024,
      layoutCount: 5
    });

    // Visit 2 (reset commits Visit 1 into BaselineStore)
    engine.resetForNavigation('https://app.example.com/dashboard');
    engine.ingest({
      type: 'network_request_start',
      timestamp: 5000,
      requestId: 'v2-req',
      url: 'https://app.example.com/api/summary',
      method: 'GET',
      resourceType: 'Fetch',
      pageUrl: 'https://app.example.com/dashboard'
    });
    engine.ingest({
      type: 'network_finished',
      timestamp: 5900,
      requestId: 'v2-req',
      url: 'https://app.example.com/api/summary',
      method: 'GET',
      resourceType: 'Fetch',
      durationMs: 900, // +350% & +700ms
      encodedDataLength: 650 * 1024 // +225% & +450 KB
    });
    engine.ingest({
      type: 'perf_metrics',
      timestamp: 6000,
      domNodeCount: 1100, // +120% & +600 nodes
      jsHeapUsedBytes: 25 * 1024 * 1024,
      layoutCount: 10
    });

    const snap = engine.getSnapshot();
    const ruleIds = new Set(snap.anomalies.map((a) => a.ruleId));
    expect(ruleIds.has('regression-latency')).toBe(true);
    expect(ruleIds.has('regression-bundle-size')).toBe(true);
    expect(ruleIds.has('regression-dom-size')).toBe(true);
    expect(snap.baselineComparison?.visitCount).toBe(1);
    expect(snap.baselineComparison?.deltas.domPct).toBeGreaterThan(100);
  });
});

describe('Phase 2: Source Map v3 VLQ resolution', () => {
  it('resolves minified call frames to original TypeScript file, line, name, and source snippet', async () => {
    const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const encodeVlq = (v: number): string => {
      let vlq = v < 0 ? ((-v) << 1) | 1 : v << 1;
      let out = '';
      do {
        let d = vlq & 31;
        vlq >>>= 5;
        if (vlq > 0) d |= 32;
        out += B64[d];
      } while (vlq > 0);
      return out;
    };
    const seg = (vals: number[]) => vals.map(encodeVlq).join('');

    const rawMap = {
      version: 3,
      sources: ['src/checkout/pricing.ts'],
      sourcesContent: [
        [
          'export function computeTotal(cart: any) {',
          '  const tax = 0.08;',
          '  return cart.subtotal * (1 + tax);',
          '}'
        ].join('\n')
      ],
      names: ['computeTotal'],
      // genCol 0 -> line 0 col 0 name 0; genCol 25 -> line 2 col 2 name 0
      mappings: `${seg([0, 0, 0, 0, 0])},${seg([25, 0, 2, 2, 0])}`
    };

    const inlineMapUrl = `data:application/json;base64,${Buffer.from(
      JSON.stringify(rawMap)
    ).toString('base64')}`;

    const resolver = new SourceMapResolver();
    resolver.registerScript('https://app.example.com/bundle.min.js', inlineMapUrl);

    const resolved = await resolver.resolveCallFrames([
      {
        functionName: 't',
        url: 'https://app.example.com/bundle.min.js',
        lineNumber: 0,
        columnNumber: 28
      }
    ]);

    expect(resolved).not.toBeNull();
    expect(resolved!.resolvedStackTrace).toContain('computeTotal (src/checkout/pricing.ts:3:3)');
    expect(resolved!.sourceSnippet).toContain('>    3 |   return cart.subtotal * (1 + tax);');
  });
});

describe('Phase 2: HAR 1.2 export', () => {
  it('produces valid HAR 1.2 JSON with request headers, postData, response headers, and timings', () => {
    const engine = new AnomalyEngine('tab-har');
    engine.setPageUrl('https://api.example.com/orders');
    engine.ingest({
      type: 'network_request_start',
      timestamp: 1_700_000_000_000,
      requestId: 'req-har-1',
      url: 'https://api.example.com/orders?limit=20',
      method: 'POST',
      resourceType: 'Fetch',
      pageUrl: 'https://api.example.com/orders',
      requestHeaders: { 'Content-Type': 'application/json', Authorization: 'Bearer test' },
      postData: '{"item":"widget"}'
    });
    engine.ingest({
      type: 'network_response',
      timestamp: 1_700_000_000_120,
      requestId: 'req-har-1',
      url: 'https://api.example.com/orders?limit=20',
      method: 'POST',
      resourceType: 'Fetch',
      status: 201,
      statusText: 'Created',
      mimeType: 'application/json',
      responseHeaders: { 'content-type': 'application/json' },
      ttfbMs: 120,
      pageUrl: 'https://api.example.com/orders'
    });
    engine.ingest({
      type: 'network_finished',
      timestamp: 1_700_000_000_180,
      requestId: 'req-har-1',
      url: 'https://api.example.com/orders?limit=20',
      method: 'POST',
      resourceType: 'Fetch',
      durationMs: 180,
      encodedDataLength: 512
    });

    const har = JSON.parse(buildHarJson(engine.getSnapshot()));
    expect(har.log.version).toBe('1.2');
    expect(har.log.creator.name).toBe('DebugBrowser');
    expect(har.log.entries).toHaveLength(1);
    expect(har.log.entries[0].request.method).toBe('POST');
    expect(har.log.entries[0].request.queryString).toEqual([{ name: 'limit', value: '20' }]);
    expect(har.log.entries[0].request.postData.text).toBe('{"item":"widget"}');
    expect(har.log.entries[0].response.status).toBe(201);
    expect(har.log.entries[0].timings.wait).toBe(120);
  });
});
