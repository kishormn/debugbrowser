import React, { useMemo, useState } from 'react';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Crosshair,
  EyeOff,
  Info,
  Link2,
  Search,
  Sparkles,
  X
} from 'lucide-react';
import type { Anomaly, AnomalyCategory, AnomalySeverity } from '../../shared/types';

interface AnomaliesViewProps {
  anomalies: Anomaly[];
  domain: string;
  mutedRules: string[];
  severityFilter: AnomalySeverity | 'all';
  onHighlightElement: (selector: string) => void;
  onDismissAnomaly: (anomalyId: string) => void;
  onToggleMuteRule: (ruleId: string, scope?: 'domain' | 'global') => void;
}

const CATEGORIES: Array<{ id: AnomalyCategory | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'runtime', label: 'Runtime' },
  { id: 'network', label: 'Network' },
  { id: 'performance', label: 'Perf' },
  { id: 'regression', label: 'Regress' },
  { id: 'security', label: 'Security' },
  { id: 'assets', label: 'Assets' },
  { id: 'accessibility', label: 'A11y' }
];

function severityBadgeStyle(severity: AnomalySeverity): string {
  switch (severity) {
    case 'critical':
      return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
    case 'high':
      return 'bg-orange-500/20 text-orange-300 border-orange-500/40';
    case 'medium':
      return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
    case 'low':
      return 'bg-sky-500/20 text-sky-300 border-sky-500/40';
    default:
      return 'bg-slate-500/20 text-slate-300 border-slate-500/40';
  }
}

function severityCardBorder(severity: AnomalySeverity): string {
  switch (severity) {
    case 'critical':
      return 'border-l-rose-500';
    case 'high':
      return 'border-l-orange-500';
    case 'medium':
      return 'border-l-amber-400';
    case 'low':
      return 'border-l-sky-400';
    default:
      return 'border-l-slate-500';
  }
}

function SeverityIcon({ severity }: { severity: AnomalySeverity }) {
  if (severity === 'critical') return <AlertOctagon className="w-3.5 h-3.5 text-rose-400 shrink-0" />;
  if (severity === 'high' || severity === 'medium') {
    return (
      <AlertTriangle
        className={`w-3.5 h-3.5 shrink-0 ${
          severity === 'high' ? 'text-orange-400' : 'text-amber-400'
        }`}
      />
    );
  }
  return <Info className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
}

export const AnomaliesView: React.FC<AnomaliesViewProps> = ({
  anomalies,
  domain,
  mutedRules,
  severityFilter,
  onHighlightElement,
  onDismissAnomaly,
  onToggleMuteRule
}) => {
  const [category, setCategory] = useState<AnomalyCategory | 'all'>('all');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [showRawStack, setShowRawStack] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const mutedSet = useMemo(() => new Set(mutedRules), [mutedRules]);

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase();
    return anomalies.filter((a) => {
      if (a.dismissed || mutedSet.has(a.ruleId)) return false;
      if (severityFilter !== 'all' && a.severity !== severityFilter) return false;
      if (category !== 'all' && a.category !== category) return false;
      if (!query) return true;
      return (
        a.title.toLowerCase().includes(query) ||
        a.description.toLowerCase().includes(query) ||
        a.ruleId.toLowerCase().includes(query) ||
        (a.evidence.url ?? '').toLowerCase().includes(query) ||
        (a.evidence.selector ?? '').toLowerCase().includes(query) ||
        (a.evidence.resolvedStackTrace ?? '').toLowerCase().includes(query)
      );
    });
  }, [anomalies, mutedSet, severityFilter, category, search]);

  const toggleExpand = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = (anomaly: Anomaly) => {
    const stack = anomaly.evidence.resolvedStackTrace || anomaly.evidence.stackTrace;
    const text = [
      `[${anomaly.severity.toUpperCase()}] ${anomaly.title}`,
      `Rule: ${anomaly.ruleId} (${anomaly.category})`,
      `Description: ${anomaly.description}`,
      `Likely Cause: ${anomaly.likelyCause}`,
      `Suggested Fix: ${anomaly.suggestedFix}`,
      anomaly.evidence.url ? `URL: ${anomaly.evidence.url}` : '',
      anomaly.evidence.selector ? `Selector: ${anomaly.evidence.selector}` : '',
      stack ? `\nStack Trace:\n${stack}` : ''
    ]
      .filter(Boolean)
      .join('\n');
    void navigator.clipboard.writeText(text);
    setCopiedId(anomaly.id);
    setTimeout(() => setCopiedId((curr) => (curr === anomaly.id ? null : curr)), 1500);
  };

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Filter Controls */}
      <div className="px-3 py-2 border-b border-slate-800/80 space-y-2 shrink-0 bg-[#0c121e]">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter anomalies by message, URL, rule, source map…"
            className="w-full h-7 pl-8 pr-2.5 rounded-md bg-[#090d16] border border-slate-800 focus:border-sky-500/70 focus:outline-none text-xs text-slate-200 placeholder:text-slate-500 select-text"
          />
        </div>

        <div className="flex items-center gap-1 overflow-x-auto scroller pb-0.5">
          {CATEGORIES.map((cat) => {
            const active = category === cat.id;
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => setCategory(cat.id)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium shrink-0 transition-colors ${
                  active
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                    : 'bg-slate-800/50 text-slate-400 border border-transparent hover:text-slate-200 hover:bg-slate-800'
                }`}
              >
                {cat.label}
              </button>
            );
          })}
        </div>

        {mutedRules.length > 0 && (
          <div className="flex items-center gap-1.5 flex-wrap text-[11px] text-slate-400">
            <span>Muted{domain ? ` on ${domain}` : ''}:</span>
            {mutedRules.map((rule) => (
              <button
                key={rule}
                type="button"
                onClick={() => onToggleMuteRule(rule, 'domain')}
                title="Click to unmute rule (or manage in Settings)"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 hover:bg-slate-700"
              >
                <span>{rule}</span>
                <X className="w-2.5 h-2.5" />
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Anomaly Cards List */}
      <div className="flex-1 overflow-y-auto p-3 space-y-2.5 scroller">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center text-center py-12 px-4">
            <CheckCircle2 className="w-9 h-9 text-emerald-400/80 mb-2.5" />
            <p className="text-sm font-medium text-slate-200">No anomalies detected</p>
            <p className="text-xs text-slate-400 mt-1 max-w-[280px]">
              DebugBrowser is actively monitoring Runtime, Network, Core Web Vitals, Regressions, Security, and Accessibility via CDP.
            </p>
          </div>
        ) : (
          filtered.map((anomaly) => {
            const isExpanded = Boolean(expandedIds[anomaly.id]);
            const correlated = anomaly.evidence.correlatedSignals ?? [];
            const hasSourceMap = Boolean(anomaly.evidence.resolvedStackTrace);
            const showingRaw = Boolean(showRawStack[anomaly.id]);

            return (
              <article
                key={anomaly.id}
                className={`rounded-lg bg-[#121a2b] border border-slate-800/90 border-l-[3px] ${severityCardBorder(
                  anomaly.severity
                )} overflow-hidden transition-colors`}
              >
                <div
                  role="button"
                  tabIndex={0}
                  onClick={() => toggleExpand(anomaly.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      toggleExpand(anomaly.id);
                    }
                  }}
                  className="p-2.5 cursor-pointer hover:bg-slate-800/35"
                >
                  <div className="flex items-start gap-2">
                    <div className="mt-0.5">
                      <SeverityIcon severity={anomaly.severity} />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap mb-1">
                        <span
                          className={`px-1.5 py-0.2 rounded border text-[10px] font-semibold uppercase tracking-wide ${severityBadgeStyle(
                            anomaly.severity
                          )}`}
                        >
                          {anomaly.severity}
                        </span>
                        <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-400 text-[10px] font-medium uppercase">
                          {anomaly.category}
                        </span>
                        {anomaly.count > 1 && (
                          <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-200 text-[10px] font-bold">
                            ×{anomaly.count}
                          </span>
                        )}
                        {correlated.length > 1 && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-violet-500/20 text-violet-300 text-[10px] font-medium">
                            <Link2 className="w-2.5 h-2.5" />
                            Correlated ({correlated.length})
                          </span>
                        )}
                        {hasSourceMap && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 text-[10px] font-medium">
                            <Code2 className="w-2.5 h-2.5" />
                            Source Map
                          </span>
                        )}
                      </div>

                      <h3 className="text-xs font-semibold text-slate-100 leading-snug break-words">
                        {anomaly.title}
                      </h3>

                      {!isExpanded && (
                        <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 break-words">
                          {anomaly.description}
                        </p>
                      )}
                    </div>

                    <span className="text-slate-500 mt-0.5 shrink-0">
                      {isExpanded ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                  </div>
                </div>

                {isExpanded && (
                  <div className="px-3 pb-3 pt-1 border-t border-slate-800/70 space-y-2.5 text-xs select-text">
                    <p className="text-[11px] text-slate-300 leading-relaxed break-words">
                      {anomaly.description}
                    </p>

                    <div className="rounded-md bg-[#0b101b] border border-slate-800/80 p-2 space-y-1.5">
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-amber-400">
                          Likely Cause
                        </span>
                        <p className="text-[11px] text-slate-300 mt-0.5 leading-relaxed">
                          {anomaly.likelyCause}
                        </p>
                      </div>
                      <div className="pt-1 border-t border-slate-800/60">
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                          <Sparkles className="w-3 h-3" />
                          Suggested Fix
                        </span>
                        <p className="text-[11px] text-slate-200 mt-0.5 leading-relaxed">
                          {anomaly.suggestedFix}
                        </p>
                      </div>
                    </div>

                    {correlated.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        <span className="text-[10px] uppercase tracking-wider text-slate-500 mr-1">
                          Signals:
                        </span>
                        {correlated.map((sig) => (
                          <span
                            key={sig}
                            className="px-1.5 py-0.5 rounded bg-violet-500/15 border border-violet-500/30 text-violet-200 text-[10px]"
                          >
                            {sig}
                          </span>
                        ))}
                      </div>
                    )}

                    {/* Original Source Code Preview from Source Map */}
                    {anomaly.evidence.sourceSnippet && (
                      <div className="space-y-1">
                        <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-emerald-400 font-semibold">
                          <span className="inline-flex items-center gap-1">
                            <Code2 className="w-3 h-3" />
                            Original Source (Source Map v3)
                          </span>
                        </div>
                        <pre className="p-2 rounded bg-[#070b12] border border-emerald-500/30 text-[10px] text-emerald-200/95 overflow-x-auto scroller">
                          {anomaly.evidence.sourceSnippet}
                        </pre>
                      </div>
                    )}

                    {/* Evidence Metadata & Stack Trace */}
                    <div className="space-y-1 text-[11px] font-mono text-slate-400">
                      {anomaly.evidence.url && (
                        <div className="truncate" title={anomaly.evidence.url}>
                          <span className="text-slate-500">URL: </span>
                          <span className="text-sky-300">{anomaly.evidence.url}</span>
                        </div>
                      )}
                      {anomaly.evidence.selector && (
                        <div className="truncate" title={anomaly.evidence.selector}>
                          <span className="text-slate-500">Selector: </span>
                          <span className="text-amber-300">{anomaly.evidence.selector}</span>
                        </div>
                      )}
                      {anomaly.evidence.sourceLocation && (
                        <div className="truncate">
                          <span className="text-slate-500">Source: </span>
                          <span className="text-slate-300">{anomaly.evidence.sourceLocation}</span>
                        </div>
                      )}
                      {(anomaly.evidence.resolvedStackTrace || anomaly.evidence.stackTrace) && (
                        <div className="mt-1.5">
                          {hasSourceMap && (
                            <div className="flex items-center justify-between mb-1 font-sans">
                              <span className="text-[10px] text-slate-400">
                                {showingRaw ? 'Minified Stack Trace' : 'Resolved Stack Trace'}
                              </span>
                              <button
                                type="button"
                                onClick={() =>
                                  setShowRawStack((prev) => ({
                                    ...prev,
                                    [anomaly.id]: !prev[anomaly.id]
                                  }))
                                }
                                className="text-[10px] text-sky-400 hover:underline select-none"
                              >
                                {showingRaw ? 'Show Resolved' : 'Show Raw'}
                              </button>
                            </div>
                          )}
                          <pre className="p-2 rounded bg-[#070b12] border border-slate-800 text-[10px] text-rose-200/90 overflow-x-auto max-h-36 scroller">
                            {hasSourceMap && !showingRaw
                              ? anomaly.evidence.resolvedStackTrace
                              : anomaly.evidence.stackTrace}
                          </pre>
                        </div>
                      )}
                    </div>

                    {/* Action Row */}
                    <div className="flex items-center gap-1.5 pt-1 flex-wrap select-none">
                      {anomaly.evidence.selector && (
                        <button
                          type="button"
                          onClick={() => onHighlightElement(anomaly.evidence.selector!)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-[11px] font-medium"
                        >
                          <Crosshair className="w-3 h-3" />
                          Highlight
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleCopy(anomaly)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px]"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedId === anomaly.id ? 'Copied!' : 'Copy'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onToggleMuteRule(anomaly.ruleId, domain ? 'domain' : 'global')}
                        title={`Persistently mute ${anomaly.ruleId}${domain ? ` on ${domain}` : ''}`}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-400 hover:text-slate-200 text-[11px]"
                      >
                        <EyeOff className="w-3 h-3" />
                        {domain ? `Mute on ${domain}` : 'Mute Rule'}
                      </button>
                      <button
                        type="button"
                        onClick={() => onDismissAnomaly(anomaly.id)}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded bg-slate-800/70 hover:bg-slate-700 text-slate-400 hover:text-slate-200 text-[11px] ml-auto"
                      >
                        <X className="w-3 h-3" />
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
};
