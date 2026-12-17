import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  Download,
  Network,
  ShieldAlert,
  Sliders,
  Terminal,
  Trash2,
  Wrench
} from 'lucide-react';
import type {
  AnomalySeverity,
  DebugBrowserSettings,
  NetworkBodyResult,
  RectBounds,
  RightPanelTab,
  RuleThresholds,
  TabTelemetrySnapshot
} from '../../shared/types';
import { AnomaliesView } from './AnomaliesView';
import { ConsoleView } from './ConsoleView';
import { NetworkView } from './NetworkView';
import { SettingsView } from './SettingsView';
import { VitalsView } from './VitalsView';

interface RightPanelProps {
  width: number;
  activePanelTab: RightPanelTab;
  telemetry: TabTelemetrySnapshot | null;
  settings: DebugBrowserSettings | null;
  onSelectPanelTab: (tab: RightPanelTab) => void;
  onHighlightElement: (selector: string) => void;
  onDismissAnomaly: (anomalyId: string) => void;
  onToggleMuteRule: (ruleId: string, scope?: 'domain' | 'global') => void;
  onClearTelemetry: () => void;
  onFetchNetworkBody: (requestId: string) => Promise<NetworkBodyResult>;
  onExportReport: (format: 'markdown' | 'json' | 'har') => void;
  onUpdateThresholds: (patch: Partial<RuleThresholds>) => Promise<void>;
  onResetSettings: () => Promise<void>;
  onRemoveMutedRule: (ruleId: string, domain?: string) => Promise<void>;
  onResetRouteBaseline: (routeKey: string) => void;
  onDevToolsBoundsChange: (bounds: RectBounds) => void;
}

const PANEL_TABS: Array<{ id: RightPanelTab; label: string; icon: React.ReactNode }> = [
  { id: 'anomalies', label: 'Anomalies', icon: <ShieldAlert className="w-3.5 h-3.5" /> },
  { id: 'console', label: 'Console', icon: <Terminal className="w-3.5 h-3.5" /> },
  { id: 'network', label: 'Network', icon: <Network className="w-3.5 h-3.5" /> },
  { id: 'vitals', label: 'Vitals', icon: <Activity className="w-3.5 h-3.5" /> },
  { id: 'settings', label: 'Rules', icon: <Sliders className="w-3.5 h-3.5" /> },
  { id: 'devtools', label: 'DevTools', icon: <Wrench className="w-3.5 h-3.5" /> }
];

export const RightPanel: React.FC<RightPanelProps> = ({
  width,
  activePanelTab,
  telemetry,
  settings,
  onSelectPanelTab,
  onHighlightElement,
  onDismissAnomaly,
  onToggleMuteRule,
  onClearTelemetry,
  onFetchNetworkBody,
  onExportReport,
  onUpdateThresholds,
  onResetSettings,
  onRemoveMutedRule,
  onResetRouteBaseline,
  onDevToolsBoundsChange
}) => {
  const [severityFilter, setSeverityFilter] = useState<AnomalySeverity | 'all'>('all');
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const devToolsSlotRef = useRef<HTMLDivElement | null>(null);
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (activePanelTab !== 'devtools' || !devToolsSlotRef.current) return;
    const el = devToolsSlotRef.current;

    const emitBounds = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        onDevToolsBoundsChange({
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height
        });
      }
    };

    emitBounds();
    const ro = new ResizeObserver(emitBounds);
    ro.observe(el);
    window.addEventListener('resize', emitBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', emitBounds);
    };
  }, [activePanelTab, width, onDevToolsBoundsChange]);

  const health = telemetry?.health;
  const counts = health?.countsBySeverity ?? { critical: 0, high: 0, medium: 0, low: 0, info: 0 };

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = (idx + 1) % PANEL_TABS.length;
      onSelectPanelTab(PANEL_TABS[next].id);
      tabRefs.current[next]?.focus();
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const prev = (idx - 1 + PANEL_TABS.length) % PANEL_TABS.length;
      onSelectPanelTab(PANEL_TABS[prev].id);
      tabRefs.current[prev]?.focus();
    }
  };

  return (
    <aside
      style={{ width }}
      className="flex flex-col h-full bg-[#0d1320] border-l border-slate-800 shrink-0 min-w-[320px]"
      aria-label="Developer diagnostics panel"
    >
      {/* Top Health Strip */}
      <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-800/80 shrink-0">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              ['critical', 'Crit', counts.critical, 'bg-rose-500/20 text-rose-300 border-rose-500/40'],
              ['high', 'High', counts.high, 'bg-orange-500/20 text-orange-300 border-orange-500/40'],
              ['medium', 'Med', counts.medium, 'bg-amber-500/20 text-amber-300 border-amber-500/40'],
              ['low', 'Low', counts.low, 'bg-sky-500/20 text-sky-300 border-sky-500/40']
            ] as const
          ).map(([sev, label, count, colorClass]) => {
            const selected = severityFilter === sev;
            return (
              <button
                key={sev}
                type="button"
                onClick={() => {
                  setSeverityFilter(selected ? 'all' : sev);
                  if (activePanelTab !== 'anomalies') onSelectPanelTab('anomalies');
                }}
                className={`px-1.5 py-0.5 rounded border text-[11px] font-semibold transition-all ${
                  selected
                    ? `${colorClass} ring-1 ring-white/40`
                    : count > 0
                      ? colorClass
                      : 'bg-slate-800/40 text-slate-500 border-slate-800'
                }`}
              >
                {label} {count}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0 relative">
          <button
            type="button"
            onClick={onClearTelemetry}
            title="Clear telemetry for current tab"
            aria-label="Clear telemetry"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setExportMenuOpen((v) => !v)}
            title="Export diagnostic report or HAR archive"
            aria-label="Export diagnostic report"
            className="p-1.5 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
          >
            <Download className="w-3.5 h-3.5" />
          </button>

          {exportMenuOpen && (
            <div className="absolute right-0 top-8 z-30 w-44 rounded-lg bg-[#131c2e] border border-slate-700 shadow-xl py-1 text-xs">
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportReport('markdown');
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-200"
              >
                Export Markdown (.md)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportReport('har');
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-200"
              >
                Export Network HAR (.har)
              </button>
              <button
                type="button"
                onClick={() => {
                  setExportMenuOpen(false);
                  onExportReport('json');
                }}
                className="w-full text-left px-3 py-1.5 hover:bg-slate-800 text-slate-200"
              >
                Export Raw JSON (.json)
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Single-Row Accessible Tablist */}
      <div
        role="tablist"
        aria-label="Diagnostics views"
        className="flex items-center border-b border-slate-800 bg-[#0b101b] overflow-x-auto scroller shrink-0"
      >
        {PANEL_TABS.map((tab, idx) => {
          const selected = activePanelTab === tab.id;
          const badge =
            tab.id === 'anomalies'
              ? health?.totalActive ?? 0
              : tab.id === 'console'
                ? telemetry?.consoleEntries.filter((c) => c.level === 'error').length ?? 0
                : tab.id === 'network'
                  ? telemetry?.networkEntries.filter((n) => n.failed || (n.status ?? 0) >= 400).length ?? 0
                  : 0;

          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              id={`diag-tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={() => onSelectPanelTab(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className="diag-tab flex items-center gap-1.5 px-2.5 h-9 text-xs font-medium text-slate-400 hover:text-slate-200 whitespace-nowrap transition-colors"
            >
              {tab.icon}
              <span>{tab.label}</span>
              {badge > 0 && (
                <span
                  className={`px-1.5 py-0.2 rounded-full text-[10px] font-semibold ${
                    tab.id === 'anomalies' && counts.critical > 0
                      ? 'bg-rose-500/25 text-rose-200'
                      : 'bg-slate-800 text-slate-300'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Active Tab Panel */}
      <div
        role="tabpanel"
        aria-labelledby={`diag-tab-${activePanelTab}`}
        className="flex-1 min-h-0 relative bg-[#0d1320]"
      >
        {activePanelTab === 'anomalies' && (
          <AnomaliesView
            anomalies={telemetry?.anomalies ?? []}
            domain={telemetry?.domain ?? ''}
            mutedRules={telemetry?.mutedRules ?? []}
            severityFilter={severityFilter}
            onHighlightElement={onHighlightElement}
            onDismissAnomaly={onDismissAnomaly}
            onToggleMuteRule={onToggleMuteRule}
          />
        )}

        {activePanelTab === 'console' && (
          <ConsoleView entries={telemetry?.consoleEntries ?? []} />
        )}

        {activePanelTab === 'network' && (
          <NetworkView
            entries={telemetry?.networkEntries ?? []}
            onFetchBody={onFetchNetworkBody}
            onExportHar={() => onExportReport('har')}
          />
        )}

        {activePanelTab === 'vitals' && telemetry && (
          <VitalsView
            vitals={telemetry.vitals}
            baselineComparison={telemetry.baselineComparison}
            onHighlightElement={onHighlightElement}
            onResetBaseline={onResetRouteBaseline}
          />
        )}

        {activePanelTab === 'settings' && (
          <SettingsView
            settings={settings}
            onUpdateThresholds={onUpdateThresholds}
            onResetSettings={onResetSettings}
            onRemoveMutedRule={onRemoveMutedRule}
          />
        )}

        {activePanelTab === 'devtools' && (
          <div
            ref={devToolsSlotRef}
            className="w-full h-full flex items-center justify-center text-xs text-slate-500 bg-[#090d16]"
          >
            Docking Chromium DevTools…
          </div>
        )}
      </div>
    </aside>
  );
};
