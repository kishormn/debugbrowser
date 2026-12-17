import React, { useMemo, useState } from 'react';
import type { ConsoleEntry } from '../../shared/types';

interface ConsoleViewProps {
  entries: ConsoleEntry[];
}

function levelClasses(level: ConsoleEntry['level']): string {
  switch (level) {
    case 'error':
      return 'bg-rose-500/10 border-l-rose-500 text-rose-200';
    case 'warning':
      return 'bg-amber-500/10 border-l-amber-400 text-amber-200';
    case 'info':
      return 'bg-sky-500/5 border-l-sky-400 text-slate-200';
    default:
      return 'bg-transparent border-l-slate-700 text-slate-300';
  }
}

export const ConsoleView: React.FC<ConsoleViewProps> = ({ entries }) => {
  const [filter, setFilter] = useState<'all' | 'error' | 'warning' | 'info'>('all');

  const filtered = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'info') return entries.filter((e) => e.level === 'info' || e.level === 'log' || e.level === 'debug');
    return entries.filter((e) => e.level === filter);
  }, [entries, filter]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-800/80 bg-[#0c121e] shrink-0">
        {(['all', 'error', 'warning', 'info'] as const).map((lvl) => (
          <button
            key={lvl}
            type="button"
            onClick={() => setFilter(lvl)}
            className={`px-2 py-0.5 rounded text-[11px] font-medium capitalize ${
              filter === lvl
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'bg-slate-800/50 text-slate-400 hover:text-slate-200'
            }`}
          >
            {lvl}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500">{filtered.length} entries</span>
      </div>

      <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 font-mono text-[11px] scroller select-text">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500 font-sans">
            No console output captured yet.
          </div>
        ) : (
          filtered.map((entry) => (
            <div key={entry.id} className={`px-3 py-2 border-l-2 ${levelClasses(entry.level)}`}>
              <div className="flex items-center gap-2 text-[10px] text-slate-500 mb-0.5">
                <span className="uppercase font-semibold">{entry.level}</span>
                <span>{new Date(entry.timestamp).toLocaleTimeString()}</span>
                {entry.url && (
                  <span className="truncate ml-auto">
                    {entry.url.split('/').pop()}
                    {entry.lineNumber ? `:${entry.lineNumber}` : ''}
                  </span>
                )}
              </div>
              <div className="whitespace-pre-wrap break-words leading-relaxed">{entry.text}</div>
              {entry.stackTrace && (
                <pre className="mt-1 text-[10px] text-slate-400 overflow-x-auto">{entry.stackTrace}</pre>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
};
