import {
  DEFAULT_RULE_THRESHOLDS,
  type RuleThresholds,
  type TelemetryEvent
} from '../../../shared/types';
import { type AnomalyDraft, normalizeUrlForFingerprint, truncateText } from './types';

export const NETWORK_DEFAULTS = {
  DUPLICATE_WINDOW_MS: 2000
} as const;

const LARGE_PAYLOAD_RESOURCE_TYPES = new Set([
  'Script',
  'Stylesheet',
  'Image',
  'Font',
  'Document',
  'XHR',
  'Fetch'
]);

export function isCorsFailure(event: Extract<TelemetryEvent, { type: 'network_failed' }>): boolean {
  const blocked = (event.blockedReason ?? '').toLowerCase();
  const cors = (event.corsError ?? '').toLowerCase();
  const err = event.errorText.toLowerCase();
  return (
    cors.length > 0 ||
    blocked.includes('cors') ||
    err.includes('cors') ||
    err.includes('blocked_by_response') ||
    (blocked === 'other' && err.includes('err_failed'))
  );
}

export function evaluateNetworkEvent(
  event: TelemetryEvent,
  thresholds: RuleThresholds = DEFAULT_RULE_THRESHOLDS
): AnomalyDraft[] {
  const drafts: AnomalyDraft[] = [];

  if (event.type === 'network_response') {
    const normalized = normalizeUrlForFingerprint(event.url);

    if (event.status >= 500) {
      drafts.push({
        fingerprint: `network-5xx:${event.method}:${normalized}:${event.status}`,
        ruleId: 'network-5xx',
        category: 'network',
        severity: 'critical',
        title: `HTTP ${event.status} Server Error (${event.method} ${truncateText(normalized, 64)})`,
        description: `The server returned ${event.status} ${event.statusText || ''} for ${event.url}.`,
        likelyCause: 'An unhandled server-side exception, upstream gateway failure, or database timeout occurred while fulfilling this request.',
        suggestedFix: 'Inspect backend logs for this endpoint and status code, add graceful client fallback UI, and implement retry with backoff if idempotent.',
        evidence: {
          url: event.url,
          method: event.method,
          status: event.status,
          ttfbMs: event.ttfbMs
        }
      });
    } else if (event.status >= 400) {
      const highPriority = event.status === 401 || event.status === 403 || event.status === 429;
      const causeMap: Record<number, string> = {
        401: 'Authentication token is missing, invalid, or expired.',
        403: 'Authenticated user lacks permissions or an API key/origin was rejected.',
        404: 'The requested route, API endpoint, or static asset does not exist at this URL.',
        429: 'Client exceeded API rate limits due to bursty or unthrottled requests.'
      };
      const fixMap: Record<number, string> = {
        401: 'Refresh credentials/session tokens and redirect or prompt for re-authentication.',
        403: 'Verify authorization scopes, CSRF tokens, and server ACL rules for this resource.',
        404: 'Fix the broken URL/path, verify deployment asset paths, or update the API route.',
        429: 'Debounce/batch client requests and respect the server Retry-After header.'
      };

      drafts.push({
        fingerprint: `network-4xx:${event.method}:${normalized}:${event.status}`,
        ruleId: 'network-4xx',
        category: 'network',
        severity: highPriority ? 'high' : 'medium',
        title: `HTTP ${event.status} Client Error (${event.method} ${truncateText(normalized, 64)})`,
        description: `Request to ${event.url} failed with HTTP ${event.status} ${event.statusText || ''}.`,
        likelyCause: causeMap[event.status] ?? 'The request payload, headers, or URL parameters were rejected by the server.',
        suggestedFix: fixMap[event.status] ?? 'Inspect request parameters, headers, and response body to fix the malformed request.',
        evidence: {
          url: event.url,
          method: event.method,
          status: event.status,
          ttfbMs: event.ttfbMs
        }
      });
    }

    if (event.ttfbMs !== undefined && event.ttfbMs > thresholds.slowTtfbMs) {
      drafts.push({
        fingerprint: `network-slow:${event.method}:${normalized}`,
        ruleId: 'network-slow-request',
        category: 'network',
        severity: event.ttfbMs > thresholds.slowTtfbMs * 3 ? 'high' : 'medium',
        title: `Slow Server Response (TTFB ${Math.round(event.ttfbMs)}ms)`,
        description: `${event.method} ${event.url} waited ${Math.round(event.ttfbMs)}ms before receiving the first byte (threshold: ${thresholds.slowTtfbMs}ms).`,
        likelyCause: 'Slow backend computation, unindexed database query, cold start, or missing edge caching.',
        suggestedFix: 'Profile the server handler, add HTTP caching headers (`Cache-Control`), or stream/paginate large responses.',
        evidence: {
          url: event.url,
          method: event.method,
          status: event.status,
          ttfbMs: Math.round(event.ttfbMs)
        }
      });
    }
  }

  if (event.type === 'network_finished') {
    const normalized = normalizeUrlForFingerprint(event.url);
    const largePayloadBytes = thresholds.largePayloadKb * 1024;

    if (event.durationMs > thresholds.slowRequestMs) {
      drafts.push({
        fingerprint: `network-slow:${event.method}:${normalized}`,
        ruleId: 'network-slow-request',
        category: 'network',
        severity: event.durationMs > thresholds.slowRequestMs * 2.5 ? 'high' : 'medium',
        title: `Slow Network Request (${Math.round(event.durationMs)}ms)`,
        description: `${event.method} ${event.url} took ${Math.round(event.durationMs)}ms to complete (threshold: ${thresholds.slowRequestMs}ms).`,
        likelyCause: 'High backend latency, large unoptimized response payload, or network congestion.',
        suggestedFix: 'Enable Brotli/gzip compression, reduce payload fields, cache responses, or move heavy work off the critical path.',
        evidence: {
          url: event.url,
          method: event.method,
          durationMs: Math.round(event.durationMs),
          transferSizeBytes: event.encodedDataLength
        }
      });
    }

    if (
      LARGE_PAYLOAD_RESOURCE_TYPES.has(event.resourceType) &&
      event.encodedDataLength > largePayloadBytes
    ) {
      const sizeMb = (event.encodedDataLength / (1024 * 1024)).toFixed(2);
      drafts.push({
        fingerprint: `network-large-payload:${normalized}`,
        ruleId: 'network-large-payload',
        category: 'network',
        severity: event.encodedDataLength > largePayloadBytes * 3 ? 'high' : 'medium',
        title: `Oversized ${event.resourceType} Payload (${sizeMb} MB)`,
        description: `${event.url} transferred ${sizeMb} MB over the network (threshold: ${thresholds.largePayloadKb} KB).`,
        likelyCause: 'Uncompressed bundle, unoptimized high-resolution image, or unpaginated API response.',
        suggestedFix:
          event.resourceType === 'Image'
            ? 'Convert images to AVIF/WebP, serve responsive sizes (`srcset`), and lazy-load below-the-fold images.'
            : 'Enable code-splitting, tree-shaking, Brotli compression, or pagination to reduce transfer size.',
        evidence: {
          url: event.url,
          method: event.method,
          transferSizeBytes: event.encodedDataLength,
          metricValue: Number(sizeMb),
          metricUnit: 'MB'
        }
      });
    }
  }

  if (event.type === 'network_failed' && !event.canceled) {
    const normalized = normalizeUrlForFingerprint(event.url);

    if (isCorsFailure(event)) {
      drafts.push({
        fingerprint: `network-cors:${normalized}`,
        ruleId: 'network-cors-blocked',
        category: 'network',
        severity: 'critical',
        title: `CORS Request Blocked (${truncateText(normalized, 64)})`,
        description: `Browser blocked cross-origin request to ${event.url} (${event.corsError || event.blockedReason || event.errorText}).`,
        likelyCause: 'The target server did not return matching `Access-Control-Allow-Origin` / preflight headers for this origin.',
        suggestedFix: 'Configure the API server to send `Access-Control-Allow-Origin`, `Access-Control-Allow-Methods`, and `Access-Control-Allow-Headers` (or proxy via your own backend).',
        evidence: {
          url: event.url,
          method: event.method,
          errorText: event.corsError || event.blockedReason || event.errorText,
          correlatedSignals: ['Network.loadingFailed (CORS)']
        }
      });
    } else {
      drafts.push({
        fingerprint: `network-failed:${event.method}:${normalized}:${event.errorText}`,
        ruleId: 'network-failed-request',
        category: 'network',
        severity: 'high',
        title: `Network Request Failed (${event.errorText || 'Connection Error'})`,
        description: `${event.method} ${event.url} failed before receiving a response: ${event.errorText}.`,
        likelyCause: 'DNS lookup failed, server refused connection, TLS certificate error, or request timed out.',
        suggestedFix: 'Verify the endpoint hostname/port is reachable, check TLS configuration, and handle network errors gracefully in the UI.',
        evidence: {
          url: event.url,
          method: event.method,
          errorText: event.errorText
        }
      });
    }
  }

  return drafts;
}

export function createDuplicateBurstDraft(
  method: string,
  url: string,
  burstCount: number
): AnomalyDraft {
  const normalized = normalizeUrlForFingerprint(url);
  return {
    fingerprint: `network-duplicate-burst:${method}:${normalized}`,
    ruleId: 'network-duplicate-burst',
    category: 'network',
    severity: burstCount >= 6 ? 'high' : 'medium',
    title: `Duplicate API Request Burst (${burstCount}× ${method} ${truncateText(normalized, 48)})`,
    description: `${burstCount} identical requests to ${url} were triggered within ${NETWORK_DEFAULTS.DUPLICATE_WINDOW_MS / 1000}s.`,
    likelyCause: 'Missing effect dependency array, un-memoized fetch inside a re-rendering component, or un-debounced user input handler.',
    suggestedFix: 'Deduplicate in-flight requests, cache responses (e.g., SWR/TanStack Query), or audit React `useEffect` dependencies.',
    evidence: {
      url,
      method,
      metricValue: burstCount,
      metricUnit: 'requests / 2s'
    }
  };
}
