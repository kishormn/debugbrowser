import type { TelemetryEvent } from '../../../shared/types';
import { type AnomalyDraft, normalizeUrlForFingerprint, truncateText } from './types';

export function evaluateSecurityEvent(event: TelemetryEvent): AnomalyDraft | null {
  if (event.type === 'network_request_start' || event.type === 'network_response') {
    const pageIsHttps = event.pageUrl.startsWith('https://');
    const reqIsHttp = event.url.startsWith('http://');
    const isLocalhost =
      event.url.startsWith('http://localhost') || event.url.startsWith('http://127.0.0.1');

    if (pageIsHttps && reqIsHttp && !isLocalhost) {
      const normalized = normalizeUrlForFingerprint(event.url);
      return {
        fingerprint: `security-mixed-content:${normalized}`,
        ruleId: 'security-mixed-content',
        category: 'security',
        severity: 'high',
        title: `Mixed Content Resource (${truncateText(normalized, 64)})`,
        description: `Insecure HTTP subresource ${event.url} was requested from HTTPS page ${event.pageUrl}.`,
        likelyCause: 'Hardcoded `http://` URL in HTML, CSS, or API configuration on an HTTPS site.',
        suggestedFix: 'Update the resource URL to `https://` or use a relative URL, and consider setting `upgrade-insecure-requests` in CSP.',
        evidence: {
          url: event.url,
          method: event.method
        }
      };
    }
  }

  if (event.type === 'browser_log') {
    const lower = event.text.toLowerCase();
    if (
      lower.includes('content security policy') ||
      lower.includes('refused to execute inline script') ||
      lower.includes('refused to load') && lower.includes('directive')
    ) {
      return {
        fingerprint: `security-csp:${event.text.slice(0, 120)}`,
        ruleId: 'security-csp-violation',
        category: 'security',
        severity: 'high',
        title: `CSP Violation: ${truncateText(event.text, 84)}`,
        description: event.text,
        likelyCause: 'A script, style, frame, or network call violated the page Content-Security-Policy header.',
        suggestedFix: 'Allowlist the legitimate origin or nonce/hash in the `Content-Security-Policy` header, or remove unintended inline scripts.',
        evidence: {
          url: event.url,
          errorText: event.text
        }
      };
    }

    if (lower.includes('mixed content')) {
      return {
        fingerprint: `security-mixed-content-log:${event.url ?? event.text.slice(0, 80)}`,
        ruleId: 'security-mixed-content',
        category: 'security',
        severity: 'high',
        title: 'Mixed Content Blocked or Warned',
        description: event.text,
        likelyCause: 'An HTTPS document attempted to load an insecure HTTP resource.',
        suggestedFix: 'Serve all subresources over HTTPS and avoid hardcoded `http://` links.',
        evidence: {
          url: event.url,
          errorText: event.text
        }
      };
    }
  }

  return null;
}
