import type { TelemetryEvent } from '../../../shared/types';
import { type AnomalyDraft, truncateText } from './types';

export function evaluateDomA11yEvent(event: TelemetryEvent): AnomalyDraft | null {
  if (event.type === 'page_observer_broken_image') {
    return {
      fingerprint: `asset-broken-image:${event.src || event.selector}`,
      ruleId: 'asset-broken-image',
      category: 'assets',
      severity: 'medium',
      title: `Broken Image Rendered (${truncateText(event.src || event.selector, 56)})`,
      description: `Image element (${event.selector}) finished loading with naturalWidth = 0.`,
      likelyCause: 'The image URL returned 404/403, failed CORS, or points to a corrupted/unsupported image format.',
      suggestedFix: 'Verify the image URL and hosting permissions, and provide an `onError` fallback image or remove the broken `<img>`.',
      evidence: {
        url: event.src,
        selector: event.selector
      }
    };
  }

  if (event.type === 'page_observer_a11y') {
    switch (event.issueType) {
      case 'missing-alt':
        return {
          fingerprint: `a11y-missing-alt:${event.selector ?? event.detail}`,
          ruleId: 'a11y-missing-alt',
          category: 'accessibility',
          severity: 'low',
          title: `Image Missing alt Attribute`,
          description: event.detail,
          likelyCause: 'An `<img>` element was rendered without an `alt` attribute, making it unreadable to screen readers.',
          suggestedFix: 'Add concise descriptive `alt="..."` text for informative images, or `alt=""` for purely decorative images.',
          evidence: {
            selector: event.selector
          }
        };

      case 'unlabeled-control':
        return {
          fingerprint: `a11y-unlabeled-control:${event.selector ?? event.detail}`,
          ruleId: 'a11y-unlabeled-control',
          category: 'accessibility',
          severity: 'medium',
          title: `Interactive Control Missing Accessible Name`,
          description: event.detail,
          likelyCause: 'An icon-only `<button>`, `<a>`, or `<input>` has no visible text, `aria-label`, or associated `<label>`.',
          suggestedFix: 'Provide a visible `<label htmlFor="...">`, meaningful inner text, or `aria-label` on the control.',
          evidence: {
            selector: event.selector
          }
        };

      case 'missing-title':
        return {
          fingerprint: 'a11y-doc-missing-title',
          ruleId: 'a11y-document-meta',
          category: 'accessibility',
          severity: 'low',
          title: 'Document Missing <title>',
          description: event.detail,
          likelyCause: 'The `<head>` lacks a non-empty `<title>` element.',
          suggestedFix: 'Add a unique, descriptive `<title>` so screen readers and browser tabs identify the page.',
          evidence: {}
        };

      case 'missing-lang':
        return {
          fingerprint: 'a11y-doc-missing-lang',
          ruleId: 'a11y-document-meta',
          category: 'accessibility',
          severity: 'low',
          title: 'Document Missing <html lang>',
          description: event.detail,
          likelyCause: 'The root `<html>` tag does not specify a `lang` attribute (e.g., `lang="en"`).',
          suggestedFix: 'Add a valid BCP 47 language code to `<html lang="en">` so assistive tech selects the right voice profile.',
          evidence: {
            selector: 'html'
          }
        };

      case 'duplicate-id':
        return {
          fingerprint: `a11y-duplicate-id:${event.detail}`,
          ruleId: 'a11y-document-meta',
          category: 'accessibility',
          severity: 'low',
          title: `Duplicate Element ID Detected`,
          description: event.detail,
          likelyCause: 'Multiple elements in the DOM share the same `id` attribute, breaking `<label for>` and ARIA references.',
          suggestedFix: 'Ensure every `id` attribute is unique across the document (use `useId()` in React components).',
          evidence: {
            selector: event.selector
          }
        };
    }
  }

  return null;
}
