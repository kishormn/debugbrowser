import React, { useEffect, useState } from 'react';
import { Check, RotateCcw, Sliders, X } from 'lucide-react';
import type { DebugBrowserSettings, RuleThresholds } from '../../shared/types';

interface SettingsViewProps {
  settings: DebugBrowserSettings | null;
  onUpdateThresholds: (patch: Partial<RuleThresholds>) => Promise<void>;
  onResetSettings: () => Promise<void>;
  onRemoveMutedRule: (ruleId: string, domain?: string) => Promise<void>;
}

interface FieldSpec {
  key: keyof RuleThresholds;
  label: string;
  unit: string;
  step?: string;
  group: 'Network' | 'Performance' | 'Regressions';
}

const THRESHOLD_FIELDS: FieldSpec[] = [
  { key: 'slowRequestMs', label: 'Slow Request Duration', unit: 'ms', group: 'Network' },
  { key: 'slowTtfbMs', label: 'Slow TTFB', unit: 'ms', group: 'Network' },
  { key: 'largePayloadKb', label: 'Oversized Payload', unit: 'KB', group: 'Network' },
  { key: 'duplicateBurstCount', label: 'Duplicate Burst Count', unit: 'reqs / 2s', group: 'Network' },
  { key: 'clsWarn', label: 'CLS Warning Threshold', unit: 'score', step: '0.01', group: 'Performance' },
  { key: 'lcpWarnMs', label: 'LCP Warning Threshold', unit: 'ms', group: 'Performance' },
  { key: 'longTaskWarnMs', label: 'Long Task Threshold', unit: 'ms', group: 'Performance' },
  { key: 'domBloatWarn', label: 'DOM Bloat Warning', unit: 'nodes', group: 'Performance' },
  { key: 'heapGrowthDeltaMb', label: 'Heap Growth Alert', unit: 'MB', group: 'Performance' },
  { key: 'regressionLatencyPct', label: 'Latency Regression', unit: '%', group: 'Regressions' },
  { key: 'regressionBundlePct', label: 'Page Weight Regression', unit: '%', group: 'Regressions' },
  { key: 'regressionDomPct', label: 'DOM Size Regression', unit: '%', group: 'Regressions' }
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onUpdateThresholds,
  onResetSettings,
  onRemoveMutedRule
}) => {
  const [draft, setDraft] = useState<RuleThresholds | null>(settings?.thresholds ?? null);
  const [savedFeedback, setSavedFeedback] = useState(false);

  useEffect(() => {
    if (settings) {
      setDraft({ ...settings.thresholds });
    }
  }, [settings]);

  if (!settings || !draft) {
    return (
      <div className="p-6 text-center text-xs text-slate-500">Loading detector settings…</div>
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    await onUpdateThresholds(draft);
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 1500);
  };

  const domainEntries = Object.entries(settings.mutedRulesByDomain);

  return (
    <div className="h-full overflow-y-auto p-3 space-y-4 scroller">
      {/* Thresholds Form */}
      <form onSubmit={handleSave} className="space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Sliders className="w-3.5 h-3.5 text-sky-400" />
            <span>Detector Thresholds</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void onResetSettings()}
              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-[11px] text-slate-300"
            >
              <RotateCcw className="w-3 h-3" />
              Defaults
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-[11px] font-semibold text-white"
            >
              {savedFeedback ? <Check className="w-3 h-3" /> : null}
              {savedFeedback ? 'Saved' : 'Save'}
            </button>
          </div>
        </div>

        {(['Network', 'Performance', 'Regressions'] as const).map((group) => (
          <div
            key={group}
            className="rounded-lg bg-[#121a2b] border border-slate-800 p-2.5 space-y-2"
          >
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              {group}
            </div>
            {THRESHOLD_FIELDS.filter((f) => f.group === group).map((field) => (
              <label
                key={field.key}
                className="flex items-center justify-between gap-2 text-xs text-slate-300"
              >
                <span className="truncate">{field.label}</span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <input
                    type="number"
                    step={field.step ?? '1'}
                    min={field.step ? '0.01' : '1'}
                    value={draft[field.key]}
                    onChange={(e) => {
                      const val = Number(e.target.value);
                      if (!Number.isNaN(val)) {
                        setDraft((prev) => (prev ? { ...prev, [field.key]: val } : prev));
                      }
                    }}
                    className="w-20 h-6 px-2 rounded bg-[#090d16] border border-slate-700 focus:border-sky-500 focus:outline-none text-right font-mono text-[11px] text-slate-100 select-text"
                  />
                  <span className="text-[10px] text-slate-500 w-12">{field.unit}</span>
                </div>
              </label>
            ))}
          </div>
        ))}
      </form>

      {/* Persisted Muted Rules */}
      <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-2.5 space-y-2.5">
        <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
          Persisted Muted Rules
        </div>

        {settings.globalMutedRules.length === 0 && domainEntries.length === 0 ? (
          <p className="text-[11px] text-slate-500">
            No rules are currently muted. Use “Mute on domain” on any anomaly card to silence noisy rules persistently.
          </p>
        ) : (
          <div className="space-y-2.5">
            {settings.globalMutedRules.length > 0 && (
              <div className="space-y-1">
                <div className="text-[11px] font-medium text-slate-300">Global (all sites)</div>
                <div className="flex flex-wrap gap-1.5">
                  {settings.globalMutedRules.map((rule) => (
                    <button
                      key={rule}
                      type="button"
                      onClick={() => void onRemoveMutedRule(rule)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-slate-200"
                    >
                      <span>{rule}</span>
                      <X className="w-3 h-3 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            )}

            {domainEntries.map(([dom, rules]) => (
              <div key={dom} className="space-y-1">
                <div className="text-[11px] font-medium text-sky-300 font-mono">{dom}</div>
                <div className="flex flex-wrap gap-1.5">
                  {rules.map((rule) => (
                    <button
                      key={`${dom}:${rule}`}
                      type="button"
                      onClick={() => void onRemoveMutedRule(rule, dom)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-[11px] font-mono text-slate-200"
                    >
                      <span>{rule}</span>
                      <X className="w-3 h-3 text-slate-400" />
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
