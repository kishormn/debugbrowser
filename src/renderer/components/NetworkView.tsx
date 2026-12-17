import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Copy, Download, Loader2, X } from 'lucide-react';
import type { NetworkBodyResult, NetworkEntry } from '../../shared/types';

interface NetworkViewProps {
  entries: NetworkEntry[];
  onFetchBody: (requestId: string) => Promise<NetworkBodyResult>;
  onExportHar: () => void;
}

type InspectorTab = 'headers' | 'payload' | 'response';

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

function tryFormatJson(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return raw;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return raw;
  }
}

export const NetworkView: React.FC<NetworkViewProps> = ({
  entries,
  onFetchBody,
  onExportHar
}) => {
  const [filter, setFilter] = useState<'all' | 'errors' | 'slow' | 'api'>('all');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('headers');
  const [bodyState, setBodyState] = useState<{
    loading: boolean;
    result: NetworkBodyResult | null;
  }>({ loading: false, result: null });
  const [copiedBody, setCopiedBody] = useState(false);

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      if (filter === 'errors') return e.failed || (e.status !== undefined && e.status >= 400);
      if (filter === 'slow') return (e.durationMs ?? 0) > 1000 || (e.ttfbMs ?? 0) > 800;
      if (filter === 'api') return e.resourceType === 'Fetch' || e.resourceType === 'XHR';
      return true;
    });
  }, [entries, filter]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.requestId === selectedId) ?? null,
    [entries, selectedId]
  );

  // Fetch response body on demand when Response tab is open for the selected request
  useEffect(() => {
    if (!selectedId || inspectorTab !== 'response') return;
    let active = true;
    setBodyState({ loading: true, result: null });
    void onFetchBody(selectedId).then((res) => {
      if (active) {
        setBodyState({ loading: false, result: res });
      }
    });
    return () => {
      active = false;
    };
  }, [selectedId, inspectorTab, onFetchBody]);

  const maxDuration = useMemo(() => {
    return Math.max(500, ...filtered.map((e) => e.durationMs ?? 0));
  }, [filtered]);

  const formattedResponseBody = useMemo(() => {
    const res = bodyState.result;
    if (!res || !res.body) return '';
    if (res.base64Encoded) return `[Base64 binary payload: ${res.body.length} chars]`;
    return tryFormatJson(res.body);
  }, [bodyState.result]);

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Toolbar */}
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

        <button
          type="button"
          onClick={onExportHar}
          disabled={entries.length === 0}
          title="Export all captured network requests as HAR 1.2 (.har)"
          className="ml-auto inline-flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-slate-200 text-[11px] font-medium"
        >
          <Download className="w-3 h-3 text-sky-400" />
          <span>HAR</span>
        </button>
      </div>

      {/* Request Table */}
      <div className="flex-1 overflow-y-auto scroller min-h-0">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            No matching network requests captured.
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="sticky top-0 bg-[#0d1320] text-slate-500 border-b border-slate-800 text-[10px] uppercase z-10">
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
                const isSelected = entry.requestId === selectedId;

                return (
                  <tr
                    key={entry.requestId}
                    onClick={() => setSelectedId(isSelected ? null : entry.requestId)}
                    className={`cursor-pointer transition-colors ${
                      isSelected
                        ? 'bg-sky-500/15'
                        : entry.anomalyIds.length > 0
                          ? 'bg-rose-500/[0.04] hover:bg-slate-800/50'
                          : 'hover:bg-slate-800/35'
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

      {/* Request/Response Inspector Drawer */}
      {selectedEntry && (
        <section
          aria-label="Network request details"
          className="h-[46%] min-h-[190px] border-t border-slate-700/90 bg-[#0a0f1a] flex flex-col shrink-0"
        >
          <div className="flex items-center gap-1 px-2.5 h-8 border-b border-slate-800 bg-[#0d1320] shrink-0">
            {(
              [
                ['headers', 'Headers'],
                ['payload', 'Payload'],
                ['response', 'Response']
              ] as const
            ).map(([tabId, label]) => (
              <button
                key={tabId}
                type="button"
                onClick={() => setInspectorTab(tabId)}
                className={`px-2 py-0.5 rounded text-[11px] font-medium ${
                  inspectorTab === tabId
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}

            <button
              type="button"
              onClick={() => setSelectedId(null)}
              aria-label="Close request inspector"
              className="ml-auto p-1 rounded hover:bg-slate-800 text-slate-400 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto p-2.5 text-[11px] font-mono scroller select-text space-y-2.5">
            {inspectorTab === 'headers' && (
              <>
                <div className="space-y-1">
                  <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-slate-400">
                    General
                  </div>
                  <div className="break-all text-slate-200">
                    <span className="text-slate-500">URL: </span>
                    {selectedEntry.url}
                  </div>
                  <div className="text-slate-300">
                    <span className="text-slate-500">Method: </span>
                    {selectedEntry.method} · <span className="text-slate-500">Status: </span>
                    {selectedEntry.status ?? 'Failed'} {selectedEntry.statusText ?? ''} ·{' '}
                    <span className="text-slate-500">Type: </span>
                    {selectedEntry.resourceType}
                  </div>
                  <div className="text-slate-300">
                    <span className="text-slate-500">TTFB: </span>
                    {selectedEntry.ttfbMs !== undefined ? `${Math.round(selectedEntry.ttfbMs)} ms` : '—'} ·{' '}
                    <span className="text-slate-500">Total: </span>
                    {selectedEntry.durationMs !== undefined ? `${Math.round(selectedEntry.durationMs)} ms` : '—'}
                  </div>
                </div>

                {selectedEntry.responseHeaders && (
                  <div className="space-y-1 pt-2 border-t border-slate-800/80">
                    <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-emerald-400">
                      Response Headers
                    </div>
                    {Object.entries(selectedEntry.responseHeaders).map(([k, v]) => (
                      <div key={k} className="break-all leading-snug">
                        <span className="text-slate-400">{k}: </span>
                        <span className="text-slate-200">{v}</span>
                      </div>
                    ))}
                  </div>
                )}

                {selectedEntry.requestHeaders && (
                  <div className="space-y-1 pt-2 border-t border-slate-800/80">
                    <div className="text-[10px] font-sans font-semibold uppercase tracking-wider text-sky-400">
                      Request Headers
                    </div>
                    {Object.entries(selectedEntry.requestHeaders).map(([k, v]) => (
                      <div key={k} className="break-all leading-snug">
                        <span className="text-slate-400">{k}: </span>
                        <span className="text-slate-200">{v}</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {inspectorTab === 'payload' && (
              <div>
                {selectedEntry.postData ? (
                  <pre className="p-2 rounded bg-[#070b12] border border-slate-800 text-[11px] text-slate-200 whitespace-pre-wrap break-all">
                    {tryFormatJson(selectedEntry.postData)}
                  </pre>
                ) : (
                  <div className="text-slate-500 font-sans text-xs py-4 text-center">
                    No request payload sent with this {selectedEntry.method} request.
                  </div>
                )}
              </div>
            )}

            {inspectorTab === 'response' && (
              <div>
                {bodyState.loading ? (
                  <div className="flex items-center justify-center gap-2 py-6 text-slate-400 font-sans text-xs">
                    <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
                    <span>Fetching response body via CDP…</span>
                  </div>
                ) : bodyState.result?.error ? (
                  <div className="text-amber-300/90 font-sans text-xs py-4 text-center">
                    {bodyState.result.error}
                  </div>
                ) : formattedResponseBody ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between font-sans text-[10px] text-slate-400">
                      <span>
                        {selectedEntry.mimeType || 'text/plain'}
                        {bodyState.result?.truncated ? ' (truncated at 512 KB)' : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(formattedResponseBody);
                          setCopiedBody(true);
                          setTimeout(() => setCopiedBody(false), 1400);
                        }}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 select-none"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedBody ? 'Copied!' : 'Copy Body'}
                      </button>
                    </div>
                    <pre className="p-2 rounded bg-[#070b12] border border-slate-800 text-[11px] text-emerald-200/90 whitespace-pre-wrap break-all">
                      {formattedResponseBody}
                    </pre>
                  </div>
                ) : (
                  <div className="text-slate-500 font-sans text-xs py-4 text-center">
                    Empty response body.
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
};
