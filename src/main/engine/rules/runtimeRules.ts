import type { TelemetryEvent } from '../../../shared/types';
import { type AnomalyDraft, truncateText } from './types';

function inferJsFix(message: string): { likelyCause: string; suggestedFix: string } {
  const lower = message.toLowerCase();
  if (lower.includes('cannot read properties of undefined') || lower.includes('cannot read properties of null')) {
    return {
      likelyCause: 'Code attempted to dereference a property on a null or undefined value (often asynchronous API state or a missing DOM node).',
      suggestedFix: 'Guard property access with optional chaining (`?.`), validate API payloads before rendering, or verify the DOM element exists.'
    };
  }
  if (lower.includes('is not a function')) {
    return {
      likelyCause: 'A variable or imported symbol expected to be callable is undefined, null, or a different type at runtime.',
      suggestedFix: 'Verify the module export/import shape and ensure the target object implements the method before invoking it.'
    };
  }
  if (lower.includes('failed to fetch') || lower.includes('networkerror')) {
    return {
      likelyCause: 'A fetch() call failed due to CORS blocking, DNS/TLS error, offline state, or an unreachable endpoint.',
      suggestedFix: 'Inspect the Network tab for blocked/failed requests, wrap fetch() in try/catch, and configure CORS headers if cross-origin.'
    };
  }
  if (lower.includes('json') && (lower.includes('unexpected token') || lower.includes('parse'))) {
    return {
      likelyCause: 'Response body was parsed as JSON, but the server returned HTML (such as a 404/500 error page) or malformed text.',
      suggestedFix: 'Check `response.ok` and `Content-Type: application/json` before calling `response.json()`.'
    };
  }
  return {
    likelyCause: 'An unhandled JavaScript runtime error interrupted script execution on the page.',
    suggestedFix: 'Inspect the stack trace below, handle edge-case inputs defensively, and add an error boundary or try/catch around failing operations.'
  };
}

export function evaluateRuntimeEvent(event: TelemetryEvent): AnomalyDraft | null {
  if (event.type === 'runtime_exception') {
    const cleanMsg = event.message.trim() || 'Uncaught JavaScript Exception';
    const advice = inferJsFix(cleanMsg);
    const kind = event.isUnhandledRejection ? 'Unhandled Promise Rejection' : 'Uncaught Exception';
    const sourceLoc = event.url
      ? `${event.url}${event.lineNumber !== undefined ? `:${event.lineNumber}` : ''}`
      : undefined;

    return {
      fingerprint: `runtime-exception:${cleanMsg.slice(0, 120)}:${event.url ?? ''}:${event.lineNumber ?? ''}`,
      ruleId: 'runtime-uncaught-exception',
      category: 'runtime',
      severity: 'critical',
      title: `${kind}: ${truncateText(cleanMsg, 88)}`,
      description: cleanMsg,
      likelyCause: advice.likelyCause,
      suggestedFix: advice.suggestedFix,
      evidence: {
        errorText: cleanMsg,
        stackTrace: event.stackTrace,
        resolvedStackTrace: event.resolvedStackTrace,
        sourceSnippet: event.sourceSnippet,
        url: event.url,
        sourceLocation: sourceLoc
      }
    };
  }

  if (event.type === 'console_message' && event.level === 'error') {
    const cleanText = event.text.trim();
    if (!cleanText) return null;
    const advice = inferJsFix(cleanText);
    const sourceLoc = event.url
      ? `${event.url}${event.lineNumber !== undefined ? `:${event.lineNumber}` : ''}`
      : undefined;

    return {
      fingerprint: `console-error:${cleanText.slice(0, 120)}`,
      ruleId: 'runtime-console-error',
      category: 'runtime',
      severity: 'high',
      title: `Console Error: ${truncateText(cleanText, 92)}`,
      description: cleanText,
      likelyCause: advice.likelyCause,
      suggestedFix: advice.suggestedFix,
      evidence: {
        errorText: cleanText,
        stackTrace: event.stackTrace,
        resolvedStackTrace: event.resolvedStackTrace,
        url: event.url,
        sourceLocation: sourceLoc
      }
    };
  }

  return null;
}
