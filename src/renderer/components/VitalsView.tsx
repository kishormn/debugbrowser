import React from 'react';
import { Activity, Cpu, Crosshair, Layers, Zap } from 'lucide-react';
import type { VitalSnapshot } from '../../shared/types';

interface VitalsViewProps {
  vitals: VitalSnapshot;
  onHighlightElement: (selector: string) => void;
}

function metricTone(val: number | null, warn: number, poor: number): string {
  if (val === null) return 'text-slate-400';
  if (val >= poor) return 'text-rose-400';
  if (val >= warn) return 'text-amber-400';
  return 'text-emerald-400';
}

export const VitalsView: React.FC<VitalsViewProps> = ({ vitals, onHighlightElement }) => {
  const heapMb =
    vitals.jsHeapUsedBytes !== null ? (vitals.jsHeapUsedBytes / (1024 * 1024)).toFixed(1) : null;

  const sparklinePoints = (() => {
    const history = vitals.jsHeapHistory;
    if (history.length < 2) return '';
    const min = Math.min(...history.map((h) => h.usedBytes));
    const max = Math.max(...history.map((h) => h.usedBytes));
    const range = Math.max(1, max - min);
    return history
      .map((point, idx) => {
        const x = (idx / (history.length - 1)) * 240;
        const y = 38 - ((point.usedBytes - min) / range) * 32;
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
  })();

  return (
    <div className="h-full overflow-y-auto p-3 space-y-3 scroller">
      <div className="grid grid-cols-2 gap-2.5">
        {/* LCP Card */}
        <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>LCP</span>
            <Zap className="w-3.5 h-3.5 text-sky-400" />
          </div>
          <div
            className={`text-xl font-bold mt-1 font-mono ${metricTone(
              vitals.lcpMs,
              2500,
              4000
            )}`}
          >
            {vitals.lcpMs !== null ? `${Math.round(vitals.lcpMs)} ms` : '—'}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Target ≤ 2,500 ms</div>
          {vitals.lcpSelector && (
            <button
              type="button"
              onClick={() => onHighlightElement(vitals.lcpSelector!)}
              className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-sky-300 hover:underline truncate max-w-full"
            >
              <Crosshair className="w-3 h-3 shrink-0" />
              <span className="truncate">{vitals.lcpSelector}</span>
            </button>
          )}
        </div>

        {/* CLS Card */}
        <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>CLS</span>
            <Activity className="w-3.5 h-3.5 text-amber-400" />
          </div>
          <div
            className={`text-xl font-bold mt-1 font-mono ${metricTone(
              vitals.clsScore,
              0.1,
              0.25
            )}`}
          >
            {vitals.clsScore.toFixed(3)}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Target ≤ 0.100</div>
          {vitals.clsSelectors.length > 0 && (
            <button
              type="button"
              onClick={() => onHighlightElement(vitals.clsSelectors[0])}
              className="mt-1.5 inline-flex items-center gap-1 text-[10px] text-amber-300 hover:underline truncate max-w-full"
            >
              <Crosshair className="w-3 h-3 shrink-0" />
              <span className="truncate">{vitals.clsSelectors[0]}</span>
            </button>
          )}
        </div>

        {/* DOM Nodes Card */}
        <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>DOM Nodes</span>
            <Layers className="w-3.5 h-3.5 text-violet-400" />
          </div>
          <div
            className={`text-xl font-bold mt-1 font-mono ${metricTone(
              vitals.domNodeCount,
              1500,
              3000
            )}`}
          >
            {vitals.domNodeCount !== null ? vitals.domNodeCount.toLocaleString() : '—'}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">Recommended ≤ 1,500</div>
        </div>

        {/* JS Heap Card */}
        <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-3">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>JS Heap</span>
            <Cpu className="w-3.5 h-3.5 text-emerald-400" />
          </div>
          <div className="text-xl font-bold mt-1 font-mono text-slate-100">
            {heapMb !== null ? `${heapMb} MB` : '—'}
          </div>
          <div className="text-[10px] text-slate-500 mt-1">
            {vitals.jsHeapHistory.length} samples (3s)
          </div>
        </div>
      </div>

      {/* JS Heap Sparkline */}
      {sparklinePoints && (
        <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-3">
          <div className="text-[11px] font-medium text-slate-300 mb-2">JS Heap Trend</div>
          <svg viewBox="0 0 240 44" className="w-full h-11 overflow-visible">
            <polyline
              fill="none"
              stroke="#38bdf8"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              points={sparklinePoints}
            />
          </svg>
        </div>
      )}

      {/* Long Tasks */}
      <div className="rounded-lg bg-[#121a2b] border border-slate-800 p-3">
        <div className="flex items-center justify-between mb-2">
          <span className="text-xs font-semibold text-slate-200">
            Main-Thread Long Tasks (&gt; 50ms)
          </span>
          <span className="text-[11px] text-slate-500">{vitals.longTasks.length}</span>
        </div>
        {vitals.longTasks.length === 0 ? (
          <p className="text-[11px] text-slate-500">No blocking long tasks detected.</p>
        ) : (
          <div className="space-y-1.5 max-h-48 overflow-y-auto scroller">
            {vitals.longTasks
              .slice()
              .reverse()
              .map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between px-2 py-1 rounded bg-[#0a0f1a] text-[11px] font-mono"
                >
                  <span className="text-slate-400">{task.name}</span>
                  <span
                    className={
                      task.durationMs > 250
                        ? 'text-rose-400 font-semibold'
                        : task.durationMs > 100
                          ? 'text-amber-300 font-semibold'
                          : 'text-slate-300'
                    }
                  >
                    {Math.round(task.durationMs)} ms
                  </span>
                </div>
              ))}
          </div>
        )}
      </div>
    </div>
  );
};
