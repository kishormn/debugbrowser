import type { WebContents } from 'electron';
import type { TelemetryEvent } from '../../shared/types';
import {
  OBSERVER_BINDING_NAME,
  OBSERVER_WORLD_NAME,
  PAGE_OBSERVER_SCRIPT
} from './pageObserver';

interface PendingRequestMeta {
  url: string;
  method: string;
  resourceType: string;
  startWallMs: number;
  startMonoSec: number;
}

interface CdpCollectorOptions {
  webContents: WebContents;
  onEvent: (event: TelemetryEvent) => void;
  onTopFrameNavigate?: (url: string) => void;
}

const PERF_POLL_INTERVAL_MS = 3000;

export class CdpCollector {
  private readonly webContents: WebContents;
  private readonly onEvent: (event: TelemetryEvent) => void;
  private readonly onTopFrameNavigate?: (url: string) => void;

  private attached = false;
  private domOverlayEnabled = false;
  private disposed = false;
  private currentPageUrl = '';
  private perfTimer: NodeJS.Timeout | null = null;
  private highlightClearTimer: NodeJS.Timeout | null = null;
  private pendingRequests = new Map<string, PendingRequestMeta>();

  constructor(options: CdpCollectorOptions) {
    this.webContents = options.webContents;
    this.onEvent = options.onEvent;
    this.onTopFrameNavigate = options.onTopFrameNavigate;
  }

  public async attach(): Promise<void> {
    if (this.disposed || this.attached || this.webContents.isDestroyed()) return;

    const dbg = this.webContents.debugger;
    try {
      if (!dbg.isAttached()) {
        dbg.attach('1.3');
      }
      this.attached = true;
    } catch (err) {
      console.warn('[CdpCollector] Failed to attach debugger:', err);
      return;
    }

    dbg.on('message', this.handleCdpMessage);
    dbg.on('detach', this.handleDetach);

    try {
      await Promise.all([
        dbg.sendCommand('Runtime.enable'),
        dbg.sendCommand('Log.enable'),
        dbg.sendCommand('Network.enable'),
        dbg.sendCommand('Page.enable'),
        dbg.sendCommand('Performance.enable')
      ]);

      await dbg.sendCommand('Runtime.addBinding', {
        name: OBSERVER_BINDING_NAME,
        executionContextName: OBSERVER_WORLD_NAME
      });

      await dbg.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source: PAGE_OBSERVER_SCRIPT,
        worldName: OBSERVER_WORLD_NAME
      });
    } catch (err) {
      console.warn('[CdpCollector] Failed to enable CDP domains:', err);
    }

    this.startPerfPolling();
  }

  public async injectObserverIntoCurrentPage(): Promise<void> {
    if (!this.attached || this.disposed || this.webContents.isDestroyed()) return;
    try {
      const dbg = this.webContents.debugger;
      const frameTree = (await dbg.sendCommand('Page.getFrameTree')) as {
        frameTree?: { frame?: { id?: string } };
      };
      const frameId = frameTree.frameTree?.frame?.id;
      if (!frameId) return;

      const world = (await dbg.sendCommand('Page.createIsolatedWorld', {
        frameId,
        worldName: OBSERVER_WORLD_NAME,
        grantUniveralAccess: false
      })) as { executionContextId?: number };

      if (world.executionContextId !== undefined) {
        await dbg.sendCommand('Runtime.evaluate', {
          expression: PAGE_OBSERVER_SCRIPT,
          contextId: world.executionContextId,
          silent: true
        });
      }
    } catch {
      // Page may be navigating or non-scriptable (e.g. about:blank)
    }
  }

  public async highlightElement(selector: string): Promise<boolean> {
    if (!this.attached || this.disposed || this.webContents.isDestroyed() || !selector) {
      return false;
    }
    const dbg = this.webContents.debugger;
    try {
      if (!this.domOverlayEnabled) {
        await Promise.all([
          dbg.sendCommand('DOM.enable'),
          dbg.sendCommand('Overlay.enable')
        ]);
        this.domOverlayEnabled = true;
      }

      // Scroll element into view first without mutating page globals
      await dbg.sendCommand('Runtime.evaluate', {
        expression: `(() => {
          const el = document.querySelector(${JSON.stringify(selector)});
          if (el && typeof el.scrollIntoView === 'function') {
            el.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
            return true;
          }
          return false;
        })()`,
        returnByValue: true,
        silent: true
      });

      const doc = (await dbg.sendCommand('DOM.getDocument', { depth: 1 })) as {
        root?: { nodeId?: number };
      };
      const rootNodeId = doc.root?.nodeId;
      if (!rootNodeId) return false;

      const query = (await dbg.sendCommand('DOM.querySelector', {
        nodeId: rootNodeId,
        selector
      })) as { nodeId?: number };

      if (!query.nodeId) return false;

      await dbg.sendCommand('Overlay.highlightNode', {
        nodeId: query.nodeId,
        highlightConfig: {
          showInfo: true,
          showStyles: false,
          contentColor: { r: 245, g: 158, b: 11, a: 0.32 },
          paddingColor: { r: 56, g: 189, b: 248, a: 0.2 },
          borderColor: { r: 245, g: 158, b: 11, a: 0.95 },
          marginColor: { r: 239, g: 68, b: 68, a: 0.18 }
        }
      });

      if (this.highlightClearTimer) clearTimeout(this.highlightClearTimer);
      this.highlightClearTimer = setTimeout(() => {
        if (!this.disposed && this.attached && !this.webContents.isDestroyed()) {
          dbg.sendCommand('Overlay.hideHighlight').catch(() => {});
        }
      }, 2800);

      return true;
    } catch {
      return false;
    }
  }

  public setPageUrl(url: string): void {
    this.currentPageUrl = url;
  }

  public clearPendingRequests(): void {
    this.pendingRequests.clear();
  }

  public dispose(): void {
    this.disposed = true;
    if (this.perfTimer) {
      clearInterval(this.perfTimer);
      this.perfTimer = null;
    }
    if (this.highlightClearTimer) {
      clearTimeout(this.highlightClearTimer);
      this.highlightClearTimer = null;
    }
    this.pendingRequests.clear();

    if (!this.webContents.isDestroyed()) {
      const dbg = this.webContents.debugger;
      dbg.removeListener('message', this.handleCdpMessage);
      dbg.removeListener('detach', this.handleDetach);
      if (dbg.isAttached()) {
        try {
          dbg.detach();
        } catch {
          // Ignore detach error
        }
      }
    }
    this.attached = false;
  }

  private startPerfPolling(): void {
    if (this.perfTimer) clearInterval(this.perfTimer);
    this.perfTimer = setInterval(async () => {
      if (this.disposed || !this.attached || this.webContents.isDestroyed()) return;
      try {
        const res = (await this.webContents.debugger.sendCommand('Performance.getMetrics')) as {
          metrics?: Array<{ name: string; value: number }>;
        };
        const metrics = res.metrics ?? [];
        const map = new Map(metrics.map((m) => [m.name, m.value]));
        const domNodeCount = Math.round(map.get('Nodes') ?? 0);
        const jsHeapUsedBytes = Math.round(map.get('JSHeapUsedSize') ?? 0);
        const layoutCount = Math.round(map.get('LayoutCount') ?? 0);

        if (domNodeCount > 0 || jsHeapUsedBytes > 0) {
          this.onEvent({
            type: 'perf_metrics',
            timestamp: Date.now(),
            domNodeCount,
            jsHeapUsedBytes,
            layoutCount
          });
        }
      } catch {
        // Ignore transient errors while navigating
      }
    }, PERF_POLL_INTERVAL_MS);
  }

  private handleDetach = (): void => {
    this.attached = false;
  };

  private handleCdpMessage = (
    _event: Electron.Event,
    method: string,
    params: Record<string, any>
  ): void => {
    if (this.disposed) return;
    const now = Date.now();

    switch (method) {
      case 'Page.frameNavigated': {
        const frame = params.frame;
        if (frame && !frame.parentId && typeof frame.url === 'string') {
          this.currentPageUrl = frame.url;
          this.onTopFrameNavigate?.(frame.url);
        }
        break;
      }

      case 'Runtime.bindingCalled': {
        if (params.name === OBSERVER_BINDING_NAME && typeof params.payload === 'string') {
          try {
            const parsed = JSON.parse(params.payload) as TelemetryEvent;
            if (parsed && typeof parsed.type === 'string') {
              this.onEvent(parsed);
            }
          } catch {
            // Ignore malformed observer payload
          }
        }
        break;
      }

      case 'Runtime.exceptionThrown': {
        const details = params.exceptionDetails ?? {};
        const exceptionObj = details.exception;
        const message =
          exceptionObj?.description ||
          exceptionObj?.value ||
          details.text ||
          'Uncaught JavaScript Exception';
        const isUnhandledRejection =
          typeof details.text === 'string' &&
          details.text.toLowerCase().includes('in promise');
        const stackTrace = this.formatStackTrace(details.stackTrace, exceptionObj?.description);

        this.onEvent({
          type: 'runtime_exception',
          timestamp: now,
          message: String(message).split('\n')[0],
          stackTrace,
          url: details.url,
          lineNumber: typeof details.lineNumber === 'number' ? details.lineNumber + 1 : undefined,
          isUnhandledRejection
        });
        break;
      }

      case 'Runtime.consoleAPICalled': {
        const rawType = String(params.type ?? 'log');
        const level = this.mapConsoleLevel(rawType);
        const args = Array.isArray(params.args) ? params.args : [];
        const text = args.map((arg: any) => this.formatRemoteObject(arg)).join(' ').trim();
        if (!text) break;

        const topFrame = params.stackTrace?.callFrames?.[0];
        this.onEvent({
          type: 'console_message',
          timestamp: now,
          level,
          text,
          url: topFrame?.url,
          lineNumber:
            typeof topFrame?.lineNumber === 'number' ? topFrame.lineNumber + 1 : undefined,
          stackTrace:
            level === 'error' || level === 'warning'
              ? this.formatStackTrace(params.stackTrace)
              : undefined
        });
        break;
      }

      case 'Log.entryAdded': {
        const entry = params.entry;
        if (!entry || !entry.text) break;
        this.onEvent({
          type: 'browser_log',
          timestamp: now,
          source: String(entry.source ?? 'other'),
          level: entry.level ?? 'info',
          text: String(entry.text),
          url: entry.url,
          lineNumber: typeof entry.lineNumber === 'number' ? entry.lineNumber + 1 : undefined,
          networkRequestId: entry.networkRequestId
        });
        break;
      }

      case 'Network.requestWillBeSent': {
        const req = params.request;
        if (!req || !params.requestId) break;
        const url = String(req.url ?? '');
        if (url.startsWith('data:') || url.startsWith('blob:')) break;

        const methodStr = String(req.method ?? 'GET');
        const resourceType = String(params.type ?? 'Other');

        this.pendingRequests.set(params.requestId, {
          url,
          method: methodStr,
          resourceType,
          startWallMs: now,
          startMonoSec: typeof params.timestamp === 'number' ? params.timestamp : 0
        });

        this.onEvent({
          type: 'network_request_start',
          timestamp: now,
          requestId: String(params.requestId),
          url,
          method: methodStr,
          resourceType,
          pageUrl: this.currentPageUrl
        });
        break;
      }

      case 'Network.responseReceived': {
        const resp = params.response;
        const requestId = String(params.requestId ?? '');
        if (!resp || !requestId) break;

        const pending = this.pendingRequests.get(requestId);
        const url = String(resp.url ?? pending?.url ?? '');
        if (url.startsWith('data:') || url.startsWith('blob:')) break;

        const timing = resp.timing;
        let ttfbMs: number | undefined;
        if (timing && typeof timing.receiveHeadersEnd === 'number' && timing.receiveHeadersEnd > 0) {
          const sendStart = typeof timing.sendStart === 'number' && timing.sendStart > 0 ? timing.sendStart : 0;
          ttfbMs = Math.max(0, timing.receiveHeadersEnd - sendStart);
        } else if (pending) {
          ttfbMs = Math.max(0, now - pending.startWallMs);
        }

        this.onEvent({
          type: 'network_response',
          timestamp: now,
          requestId,
          url,
          method: pending?.method ?? 'GET',
          resourceType: String(params.type ?? pending?.resourceType ?? 'Other'),
          status: Number(resp.status ?? 0),
          statusText: String(resp.statusText ?? ''),
          mimeType: resp.mimeType,
          ttfbMs,
          pageUrl: this.currentPageUrl
        });
        break;
      }

      case 'Network.loadingFinished': {
        const requestId = String(params.requestId ?? '');
        const pending = this.pendingRequests.get(requestId);
        if (!pending) break;
        this.pendingRequests.delete(requestId);

        let durationMs = Math.max(0, now - pending.startWallMs);
        if (typeof params.timestamp === 'number' && pending.startMonoSec > 0) {
          durationMs = Math.max(0, (params.timestamp - pending.startMonoSec) * 1000);
        }

        this.onEvent({
          type: 'network_finished',
          timestamp: now,
          requestId,
          url: pending.url,
          method: pending.method,
          resourceType: pending.resourceType,
          durationMs,
          encodedDataLength: Number(params.encodedDataLength ?? 0)
        });
        break;
      }

      case 'Network.loadingFailed': {
        const requestId = String(params.requestId ?? '');
        const pending = this.pendingRequests.get(requestId);
        if (!pending) break;
        this.pendingRequests.delete(requestId);

        this.onEvent({
          type: 'network_failed',
          timestamp: now,
          requestId,
          url: pending.url,
          method: pending.method,
          resourceType: pending.resourceType,
          errorText: String(params.errorText ?? 'net::ERR_FAILED'),
          blockedReason: params.blockedReason ? String(params.blockedReason) : undefined,
          corsError: params.corsErrorStatus?.corsError
            ? String(params.corsErrorStatus.corsError)
            : undefined,
          canceled: Boolean(params.canceled)
        });
        break;
      }

      default:
        break;
    }
  };

  private mapConsoleLevel(type: string): 'error' | 'warning' | 'info' | 'log' | 'debug' {
    switch (type) {
      case 'error':
      case 'assert':
        return 'error';
      case 'warning':
        return 'warning';
      case 'info':
        return 'info';
      case 'debug':
      case 'trace':
        return 'debug';
      default:
        return 'log';
    }
  }

  private formatRemoteObject(obj: any): string {
    if (!obj) return '';
    if (obj.value !== undefined) {
      return typeof obj.value === 'string' ? obj.value : JSON.stringify(obj.value);
    }
    if (obj.description) return String(obj.description);
    if (obj.unserializableValue) return String(obj.unserializableValue);
    return obj.type ? `[${obj.type}]` : '';
  }

  private formatStackTrace(stackTrace?: any, fallbackDescription?: string): string | undefined {
    const frames = stackTrace?.callFrames;
    if (Array.isArray(frames) && frames.length > 0) {
      return frames
        .slice(0, 10)
        .map((f: any) => {
          const fn = f.functionName || '(anonymous)';
          const loc = f.url ? `${f.url}:${(f.lineNumber ?? 0) + 1}:${(f.columnNumber ?? 0) + 1}` : 'native';
          return `    at ${fn} (${loc})`;
        })
        .join('\n');
    }
    if (fallbackDescription && fallbackDescription.includes('\n')) {
      return fallbackDescription;
    }
    return undefined;
  }
}
