import type {
  Anomaly,
  AnomalyCategory,
  AnomalySeverity,
  HealthSummary
} from '../../shared/types';

const SEVERITY_WEIGHTS: Record<AnomalySeverity, number> = {
  critical: 18,
  high: 9,
  medium: 4,
  low: 1.5,
  info: 0
};

const CATEGORY_CAPS: Record<AnomalyCategory, number> = {
  runtime: 38,
  network: 34,
  performance: 24,
  security: 24,
  assets: 14,
  accessibility: 12
};

export function computeHealthSummary(
  anomalies: Anomaly[],
  mutedRules: Set<string> = new Set()
): HealthSummary {
  const countsBySeverity: Record<AnomalySeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0
  };

  const countsByCategory: Record<AnomalyCategory, number> = {
    runtime: 0,
    network: 0,
    performance: 0,
    security: 0,
    assets: 0,
    accessibility: 0
  };

  const categoryDeductions: Record<AnomalyCategory, number> = {
    runtime: 0,
    network: 0,
    performance: 0,
    security: 0,
    assets: 0,
    accessibility: 0
  };

  let totalActive = 0;

  for (const anomaly of anomalies) {
    if (anomaly.dismissed || mutedRules.has(anomaly.ruleId)) {
      continue;
    }
    totalActive += 1;
    countsBySeverity[anomaly.severity] += 1;
    countsByCategory[anomaly.category] += 1;

    // Repeated occurrences add a small logarithmic penalty so storms still register
    const repeatMultiplier = 1 + Math.min(0.6, Math.log10(Math.max(1, anomaly.count)) * 0.3);
    const penalty = SEVERITY_WEIGHTS[anomaly.severity] * repeatMultiplier;
    categoryDeductions[anomaly.category] = Math.min(
      CATEGORY_CAPS[anomaly.category],
      categoryDeductions[anomaly.category] + penalty
    );
  }

  const totalDeduction = Object.values(categoryDeductions).reduce((sum, val) => sum + val, 0);
  const score = Math.max(0, Math.round(100 - totalDeduction));

  let grade: HealthSummary['grade'] = 'A';
  if (score < 50) grade = 'F';
  else if (score < 65) grade = 'D';
  else if (score < 80) grade = 'C';
  else if (score < 92) grade = 'B';

  return {
    score,
    grade,
    countsBySeverity,
    countsByCategory,
    totalActive
  };
}
