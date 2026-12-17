import type { AnomalyCategory, AnomalyEvidence, AnomalySeverity } from '../../../shared/types';

export interface AnomalyDraft {
  fingerprint: string;
  ruleId: string;
  category: AnomalyCategory;
  severity: AnomalySeverity;
  title: string;
  description: string;
  likelyCause: string;
  suggestedFix: string;
  evidence: AnomalyEvidence;
}

export function normalizeUrlForFingerprint(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    return rawUrl.split('?')[0] ?? rawUrl;
  }
}

export function truncateText(text: string, max = 160): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max - 1)}…`;
}
