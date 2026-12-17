import React, { useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import type { NetworkEntry } from '../../shared/types';

interface NetworkViewProps {
  entries: NetworkEntry[];
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function statusPill(entry: NetworkEntry): { label: string; className: string } {
  if (entry.failed) {
    return {
      label: entry.corsError ? 'CORS' : 'ERR',
      className: 'bg-rose-500/20 text-rose-300 border-rose-500/40'
    };
  }
  if (!entry.status) {
    return { label: '…', className: 'bg-slate-700/60 text-slate-400 border-slate-700' };
  }
  if (entry.status >= 500) {
    return { label: String(entry.status), className: 'bg-rose-500/20 text-rose-300 border-rose-500/40' };
  }
  if (entry.status >= 400) {
    return { label: String(entry.status), className: 'bg-amber-500/20 text-amber-300 border-amber-500/40' };
  }
  if (entry.status >= 300) {
    return { label: String(entry.status), className: 'bg-sky-500/20 text-sky-300 border-sky-500/40' };
  }
  return { label: String(entry.status), className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35' };
}

function shortPath(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return `${parsed.pathname}${parsed.search}` || parsed.host;
  } catch {
    return rawUrl;
  }
}

export const NetworkView: React.FC<NetworkViewProps> = ({ entries }) => {
  const [filter, setFilter] = useState<'all' | 'errors' | 'slow' | 'api'>('all');

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      if (filter === 'errors') return e.failed || (e.status !== undefined && e.status >= 400);
      if (filter === 'slow') return (e.durationMs ?? 0) > 1000 || (e.ttfbMs ?? 0) > 800;
      if (filter === 'api') return e.resourceType === 'Fetch' || e.resourceType === 'XHR';
      return true;
    });
  }, [entries, filter]);

  const maxDuration = useMemo(() => {
    return Math.max(500, ...filtered.map((e) => e.durationMs ?? 0));
  }, [filtered]);

  return (
    <div className="flex flex-col h-full min-h-0">
      <div className="flex items-center gap-1.5 px-3 py-2 border-b border-slate-800/80 bg-[#0c121e] shrink-0">
        {(
          [
            ['all', 'All'],
            ['errors', 'Errors'],
            ['slow', 'Slow'],
            ['api', 'Fetch/XHR']
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setFilter(id)}
            className={`px-2 py-0.5 rounded text-[11px] font-medium ${
              filter === id
                ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                : 'bg-slate-800/50 text-slate-400 hover:text-slate-200'
            }`}
          >
            {label}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-slate-500">{filtered.length} reqs</span>
      </div>

      <div className="flex-1 overflow-y-auto scroller">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No matching network requests captured.
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="sticky top-0 bg-[#0d1320] text-slate-500 border-b border-slate-800 text-[10px] uppercase">
              <tr>
                <th className="py-1.5 pl-3 pr-1.5 font-medium">Status</th>
                <th className="py-1.5 px-1.5 font-medium">Endpoint</th>
                <th className="py-1.5 px-1.5 font-medium text-right">Size</th>
                <th className="py-1.5 pl-1.5 pr-3 font-medium text-right">Time</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 font-mono">
              {filtered.map((entry) => {
                const pill = statusPill(entry);
                const dur = entry.durationMs !== undefined ? Math.round(entry.durationMs) : null;
                const barWidth = dur ? Math.min(100, Math.round((dur / maxDuration) * 100)) : 0;

                return (
                  <tr
                    key={entry.requestId}
                    className={`hover:bg-slate-800/35 ${
                      entry.anomalyIds.length > 0 ? 'bg-rose-500/[0.04]' : ''
                    }`}
                  >
                    <td className="py-1.5 pl-3 pr-1.5 whitespace-nowrap">
                      <span
                        className={`inline-block px-1.5 py-0.2 rounded border text-[10px] font-semibold ${pill.className}`}
                      >
                        {pill.label}
                      </span>
                    </td>
                    <td className="py-1.5 px-1.5 max-w-[180px]" title={entry.url}>
                      <div className="flex items-center gap-1.5">
                        <span className="text-[10px] text-slate-500 shrink-0">{entry.method}</span>
                        <span className="truncate text-slate-200">{shortPath(entry.url)}</span>
                        {entry.anomalyIds.length > 0 && (
                          <AlertTriangle className="w-3 h-3 text-amber-400 shrink-0" />
                        )}
                      </div>
                      {entry.errorText && (
                        <div className="text-[10px] text-rose-400 truncate">{entry.errorText}</div>
                      )}
                    </td>
                    <td className="py-1.5 px-1.5 text-right text-slate-400 whitespace-nowrap">
                      {formatBytes(entry.encodedDataLength)}
                    </td>
                    <td className="py-1.5 pl-1.5 pr-3 text-right whitespace-nowrap">
                      <div className="text-slate-300">{dur !== null ? `${dur} ms` : '…'}</div>
                      {dur !== null && (
                        <div className="w-14 h-1 bg-slate-800 rounded-full overflow-hidden ml-auto mt-0.5">
                          <div
                            className={`h-full rounded-full ${
                              dur > 1500 ? 'bg-rose-500' : dur > 600 ? 'bg-amber-400' : 'bg-sky-400'
                            }`}
                            style={{ width: `${Math.max(8, barWidth)}%` }}
                          />
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
