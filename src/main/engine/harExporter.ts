import type { NetworkEntry, TabTelemetrySnapshot } from '../../shared/types';

function toHeaderPairs(headers?: Record<string, string>): Array<{ name: string; value: string }> {
  if (!headers) return [];
  return Object.entries(headers).map(([name, value]) => ({
    name,
    value: String(value)
  }));
}

function parseQueryString(rawUrl: string): Array<{ name: string; value: string }> {
  try {
    const parsed = new URL(rawUrl);
    return Array.from(parsed.searchParams.entries()).map(([name, value]) => ({ name, value }));
  } catch {
    return [];
  }
}

function mapNetworkEntryToHar(entry: NetworkEntry, pageId: string) {
  const duration = Math.max(0, Math.round(entry.durationMs ?? 0));
  const wait = Math.max(0, Math.round(entry.ttfbMs ?? 0));
  const receive = Math.max(0, duration - wait);
  const bodySize = Math.max(0, entry.encodedDataLength ?? 0);

  return {
    pageref: pageId,
    startedDateTime: new Date(entry.startTime).toISOString(),
    time: duration,
    request: {
      method: entry.method,
      url: entry.url,
      httpVersion: 'HTTP/1.1',
      cookies: [],
      headers: toHeaderPairs(entry.requestHeaders),
      queryString: parseQueryString(entry.url),
      ...(entry.postData
        ? {
            postData: {
              mimeType: entry.requestHeaders?.['Content-Type'] || entry.requestHeaders?.['content-type'] || 'text/plain',
              text: entry.postData
            }
          }
        : {}),
      headersSize: -1,
      bodySize: entry.postData ? Buffer.byteLength(entry.postData, 'utf-8') : 0
    },
    response: {
      status: entry.status ?? 0,
      statusText: entry.statusText ?? (entry.failed ? entry.errorText ?? 'Failed' : ''),
      httpVersion: 'HTTP/1.1',
      cookies: [],
      headers: toHeaderPairs(entry.responseHeaders),
      content: {
        size: bodySize,
        mimeType: entry.mimeType || 'application/octet-stream'
      },
      redirectURL: '',
      headersSize: -1,
      bodySize
    },
    cache: {},
    timings: {
      send: 0,
      wait,
      receive
    },
    _resourceType: entry.resourceType,
    _anomalyIds: entry.anomalyIds
  };
}

export function buildHarJson(snapshot: TabTelemetrySnapshot): string {
  const pageId = `page_${snapshot.tabId}`;
  const firstStart =
    snapshot.networkEntries.length > 0
      ? snapshot.networkEntries[0].startTime
      : Date.now();

  const har = {
    log: {
      version: '1.2',
      creator: {
        name: 'DebugBrowser',
        version: '0.2.0'
      },
      pages: [
        {
          startedDateTime: new Date(firstStart).toISOString(),
          id: pageId,
          title: snapshot.url || 'Untitled Page',
          pageTimings: {
            onContentLoad: -1,
            onLoad: snapshot.vitals.lcpMs !== null ? Math.round(snapshot.vitals.lcpMs) : -1
          }
        }
      ],
      entries: snapshot.networkEntries.map((entry) => mapNetworkEntryToHar(entry, pageId))
    }
  };

  return JSON.stringify(har, null, 2);
}
