import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  FlaskConical,
  Globe,
  Lock,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  RotateCw,
  ShieldAlert,
  X
} from 'lucide-react';
import type { HealthSummary, TabInfo } from '../../shared/types';

interface TopBarProps {
  tabs: TabInfo[];
  activeTab: TabInfo | null;
  health: HealthSummary | null;
  panelOpen: boolean;
  onSelectTab: (tabId: string) => void;
  onCreateTab: () => void;
  onCloseTab: (tabId: string) => void;
  onNavigate: (url: string) => void;
  onGoBack: () => void;
  onGoForward: () => void;
  onReload: () => void;
  onOpenPlayground: () => void;
  onTogglePanel: () => void;
}

function getScoreBadgeClasses(score: number): string {
  if (score >= 90) return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
  if (score >= 75) return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  return 'bg-rose-500/15 text-rose-300 border-rose-500/40';
}

export const TopBar: React.FC<TopBarProps> = ({
  tabs,
  activeTab,
  health,
  panelOpen,
  onSelectTab,
  onCreateTab,
  onCloseTab,
  onNavigate,
  onGoBack,
  onGoForward,
  onReload,
  onOpenPlayground,
  onTogglePanel
}) => {
  const [urlInput, setUrlInput] = useState(activeTab?.url ?? '');

  useEffect(() => {
    setUrlInput(activeTab?.url ?? '');
  }, [activeTab?.id, activeTab?.url]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (urlInput.trim()) {
      onNavigate(urlInput.trim());
    }
  };

  const isHttps = (activeTab?.url ?? '').startsWith('https://');
  const score = health?.score ?? activeTab?.healthScore ?? 100;
  const grade = health?.grade ?? 'A';
  const criticalCount = health?.countsBySeverity.critical ?? activeTab?.criticalCount ?? 0;

  return (
    <header className="flex flex-col bg-[#0d1320] border-b border-slate-800 shrink-0">
      {/* Row 1: Browser Tab Strip */}
      <div className="flex items-center gap-1 px-2 pt-1.5 h-9 border-b border-slate-800/70">
        <div
          className="flex items-center gap-1.5 pr-2 mr-1 border-r border-slate-800/90 shrink-0"
          title="Sherlock Developer Browser"
        >
          <img
            src="./favicon.png"
            alt="Sherlock"
            className="w-5 h-5 rounded-full ring-1 ring-amber-400/40"
          />
          <span className="text-xs font-bold tracking-tight text-amber-300/95">Sherlock</span>
        </div>

        <div className="flex items-center gap-1 overflow-x-auto flex-1 min-w-0 scroller">
          {tabs.map((tab) => {
            const active = tab.id === activeTab?.id;
            return (
              <div
                key={tab.id}
                onClick={() => onSelectTab(tab.id)}
                role="button"
                tabIndex={0}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelectTab(tab.id);
                  }
                }}
                className={`group flex items-center gap-1.5 px-2.5 h-7 rounded-t-md text-xs cursor-pointer max-w-[220px] min-w-[115px] transition-colors border-t border-x ${
                  active
                    ? 'bg-[#131c2e] text-slate-100 border-slate-700/80'
                    : 'bg-transparent text-slate-400 border-transparent hover:bg-slate-800/50 hover:text-slate-200'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    tab.isLoading
                      ? 'bg-sky-400 animate-pulse'
                      : tab.criticalCount > 0
                        ? 'bg-rose-500'
                        : tab.activeAnomalyCount > 0
                          ? 'bg-amber-400'
                          : 'bg-emerald-400'
                  }`}
                />
                <span className="truncate flex-1">{tab.title || tab.url}</span>
                {tab.activeAnomalyCount > 0 && (
                  <span
                    className={`px-1 py-0.2 rounded text-[10px] font-semibold shrink-0 ${
                      tab.criticalCount > 0
                        ? 'bg-rose-500/20 text-rose-300'
                        : 'bg-amber-500/20 text-amber-300'
                    }`}
                  >
                    {tab.activeAnomalyCount}
                  </span>
                )}
                <button
                  type="button"
                  aria-label={`Close ${tab.title}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCloseTab(tab.id);
                  }}
                  className="p-0.5 rounded hover:bg-slate-700/80 text-slate-500 hover:text-slate-200 opacity-70 group-hover:opacity-100"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={onCreateTab}
            aria-label="New tab"
            title="New Tab (Ctrl/Cmd+T)"
            className="flex items-center justify-center w-6 h-6 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-100 shrink-0 ml-0.5"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>

        <button
          type="button"
          onClick={onOpenPlayground}
          title="Open built-in Anomaly Playground in a new tab"
          className="flex items-center gap-1.5 px-2.5 h-6 rounded bg-sky-500/10 hover:bg-sky-500/20 border border-sky-500/30 text-sky-300 text-[11px] font-medium shrink-0 transition-colors"
        >
          <FlaskConical className="w-3 h-3" />
          <span>Playground</span>
        </button>
      </div>

      {/* Row 2: Navigation Controls + URL Bar + Health Badge */}
      <div className="flex items-center gap-2 px-2.5 h-11">
        <div className="flex items-center gap-0.5">
          <button
            type="button"
            onClick={onGoBack}
            disabled={!activeTab?.canGoBack}
            aria-label="Go back"
            className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onGoForward}
            disabled={!activeTab?.canGoForward}
            aria-label="Go forward"
            className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800 disabled:opacity-30 disabled:pointer-events-none"
          >
            <ArrowRight className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={onReload}
            aria-label="Reload page"
            className="p-1.5 rounded-md text-slate-300 hover:bg-slate-800"
          >
            <RotateCw className={`w-3.5 h-3.5 ${activeTab?.isLoading ? 'animate-spin text-sky-400' : ''}`} />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 flex items-center relative">
          <span className="absolute left-3 text-slate-400 pointer-events-none">
            {isHttps ? (
              <Lock className="w-3.5 h-3.5 text-emerald-400" />
            ) : (
              <Globe className="w-3.5 h-3.5 text-slate-400" />
            )}
          </span>
          <input
            type="text"
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            placeholder="Enter URL or search query (e.g., localhost:3000 or example.com)"
            aria-label="Address bar"
            className="w-full h-8 pl-8 pr-3 rounded-lg bg-[#090d16] border border-slate-700/80 focus:border-sky-500 focus:outline-none text-xs text-slate-100 placeholder:text-slate-500 select-text"
          />
        </form>

        <button
          type="button"
          onClick={onTogglePanel}
          title="Page Health Score — click to toggle right Diagnostics panel (Ctrl/Cmd+Shift+I)"
          className={`flex items-center gap-1.5 px-2.5 h-8 rounded-lg border text-xs font-semibold transition-colors shrink-0 ${getScoreBadgeClasses(
            score
          )}`}
        >
          {criticalCount > 0 && <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />}
          <span>Health {score}</span>
          <span className="opacity-75">({grade})</span>
        </button>

        <button
          type="button"
          onClick={onTogglePanel}
          aria-label={panelOpen ? 'Hide diagnostics panel' : 'Show diagnostics panel'}
          title={panelOpen ? 'Hide Diagnostics Panel (Ctrl/Cmd+Shift+I)' : 'Show Diagnostics Panel'}
          className="flex items-center gap-1.5 px-2.5 h-8 rounded-lg bg-slate-800/80 hover:bg-slate-700/80 border border-slate-700 text-slate-200 text-xs font-medium shrink-0"
        >
          {panelOpen ? (
            <PanelRightClose className="w-4 h-4 text-sky-400" />
          ) : (
            <PanelRightOpen className="w-4 h-4 text-slate-300" />
          )}
          <span className="hidden xl:inline">DevTools</span>
        </button>
      </div>
    </header>
  );
};
