import { describe, expect, it } from 'vitest';
import { AnomalyEngine } from '../../src/main/engine/anomalyEngine';

describe('AnomalyEngine cross-domain root-cause correlation', () => {
  it('merges Network CORS failure + Browser Log CORS warning + Runtime Failed-to-fetch into a single correlated anomaly', () => {
    const engine = new AnomalyEngine('tab-corr');
    engine.setPageUrl('http://127.0.0.1:4000/');

    // 1. Network.loadingFailed with CORS reason
    engine.ingest({
      type: 'network_request_start',
      timestamp: 1000,
      requestId: 'req-cors-1',
      url: 'http://127.0.0.1:5000/api/private-data',
      method: 'GET',
      resourceType: 'Fetch',
      pageUrl: 'http://127.0.0.1:4000/'
    });

    engine.ingest({
      type: 'network_failed',
      timestamp: 1020,
      requestId: 'req-cors-1',
      url: 'http://127.0.0.1:5000/api/private-data',
      method: 'GET',
      resourceType: 'Fetch',
      errorText: 'net::ERR_FAILED',
      corsError: 'MissingAllowOriginHeader'
    });

    // 2. Chromium Log.entryAdded CORS violation message
    engine.ingest({
      type: 'browser_log',
      timestamp: 1025,
      source: 'security',
      level: 'error',
      text: "Access to fetch at 'http://127.0.0.1:5000/api/private-data' from origin 'http://127.0.0.1:4000' has been blocked by CORS policy: No 'Access-Control-Allow-Origin' header is present on the requested resource."
    });

    // 3. Uncaught Promise rejection: TypeError: Failed to fetch
    engine.ingest({
      type: 'runtime_exception',
      timestamp: 1030,
      message: 'TypeError: Failed to fetch',
      isUnhandledRejection: true,
      stackTrace: '    at HTMLButtonElement.<anonymous> (http://127.0.0.1:4000/:195:9)'
    });

    const snap = engine.getSnapshot();
    expect(snap.anomalies).toHaveLength(1);

    const corsAnomaly = snap.anomalies[0];
    expect(corsAnomaly.ruleId).toBe('network-cors-blocked');
    expect(corsAnomaly.severity).toBe('critical');
    expect(corsAnomaly.evidence.correlatedSignals).toEqual([
      'Network.loadingFailed (CORS)',
      'Browser Log (CORS policy violation)',
      'Runtime Exception (TypeError: Failed to fetch)'
    ]);
    expect(corsAnomaly.evidence.stackTrace).toContain('127.0.0.1:4000');
  });

  it('clears previous anomalies cleanly on cross-document navigation', () => {
    const engine = new AnomalyEngine('tab-nav');
    engine.ingest({
      type: 'runtime_exception',
      timestamp: 1000,
      message: 'Old page error'
    });
    expect(engine.getSnapshot().anomalies).toHaveLength(1);

    engine.resetForNavigation('https://fresh.example.com');
    const after = engine.getSnapshot();
    expect(after.url).toBe('https://fresh.example.com');
    expect(after.anomalies).toHaveLength(0);
    expect(after.health.score).toBe(100);
  });
});
