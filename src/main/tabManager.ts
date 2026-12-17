import { BaseWindow, WebContentsView } from 'electron';
import { IPC_CHANNELS } from '../shared/channels';
import type {
  BrowserStatePayload,
  DebugBrowserSettings,
  NetworkBodyResult,
  RectBounds,
  RuleThresholds,
  TabInfo,
  TabTelemetrySnapshot
} from '../shared/types';
import { AnomalyEngine } from './engine/anomalyEngine';
import { buildHarJson } from './engine/harExporter';
import type { BaselineStore } from './persistence/baselineStore';
import type { SettingsStore } from './persistence/settingsStore';
import { CdpCollector } from './telemetry/cdpCollector';

interface ManagedTab {
  id: string;
  view: WebContentsView;
  engine: AnomalyEngine;
  collector: CdpCollector;
  title: string;
  url: string;
  isLoading: boolean;
  settleBaselineTimer: NodeJS.Timeout | null;
}

export function normalizeUserUrl(rawInput: string): string {
  const trimmed = rawInput.trim();
  if (!trimmed) return 'about:blank';
  if (/^(https?|file|about):\/\//i.test(trimmed) || trimmed.startsWith('about:')) {
    return trimmed;
  }
  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/.*)?$/i.test(trimmed)) {
    return `http://${trimmed}`;
  }
  if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+(:\d+)?(\/.*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return `https://duckduckgo.com/?q=${encodeURIComponent(trimmed)}`;
}

export class TabManager {
  private readonly window: BaseWindow;
  private readonly shellView: WebContentsView;
  private readonly playgroundUrl: string;
  private readonly settingsStore: SettingsStore;
  private readonly baselineStore: BaselineStore;

  private tabs = new Map<string, ManagedTab>();
  private tabOrder: string[] = [];
  private activeTabId: string | null = null;
  private tabSeq = 0;

  private viewportBounds: RectBounds = { x: 0, y: 84, width: 960, height: 800 };
  private nativeDevToolsView: WebContentsView | null = null;
  private nativeDevToolsOpen = false;
  private nativeDevToolsBounds: RectBounds = { x: 960, y: 120, width: 460, height: 760 };

  private telemetryFlushTimers = new Map<string, NodeJS.Timeout>();

  constructor(
    window: BaseWindow,
    shellView: WebContentsView,
    playgroundUrl: string,
    settingsStore: SettingsStore,
    baselineStore: BaselineStore
  ) {
    this.window = window;
    this.shellView = shellView;
    this.playgroundUrl = playgroundUrl;
    this.settingsStore = settingsStore;
    this.baselineStore = baselineStore;
  }

  public getPlaygroundUrl(): string {
    return this.playgroundUrl;
  }

  public async createTab(rawUrl?: string): Promise<TabInfo> {
    this.tabSeq += 1;
    const id = `tab-${this.tabSeq}`;
    const targetUrl = rawUrl ? normalizeUserUrl(rawUrl) : this.playgroundUrl;

    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        partition: 'persist:debugbrowser-pages'
      }
    });

    const engine = new AnomalyEngine(id, {
      settingsStore: this.settingsStore,
      baselineStore: this.baselineStore
    });
    engine.setPageUrl(targetUrl);

    const collector = new CdpCollector({
      webContents: view.webContents,
      onEvent: (event) => {
        engine.ingest(event);
        this.scheduleTelemetryPush(id);
      },
      onTopFrameNavigate: (url) => {
        const tab = this.tabs.get(id);
        if (tab) {
          tab.url = url;
          engine.setPageUrl(url);
          this.broadcastBrowserState();
        }
      },
      onResolvedStackTrace: (rawStack, resolvedStack, snippet) => {
        if (engine.attachResolvedStackTrace(rawStack, resolvedStack, snippet)) {
          this.scheduleTelemetryPush(id);
        }
      }
    });

    const tab: ManagedTab = {
      id,
      view,
      engine,
      collector,
      title: 'Loading…',
      url: targetUrl,
      isLoading: true,
      settleBaselineTimer: null
    };

    this.tabs.set(id, tab);
    this.tabOrder.push(id);

    this.bindWebContentsEvents(tab);
    this.switchTab(id);

    // Ensure a renderer process exists before enabling CDP domains, then arm CDP before loading targetUrl
    try {
      await view.webContents.loadURL('about:blank');
    } catch {
      // Ignore transient abort
    }
    await collector.attach();

    tab.engine.resetForNavigation(targetUrl);
    tab.collector.setPageUrl(targetUrl);
    void view.webContents.loadURL(targetUrl).catch((err) => {
      if (err && String(err).includes('ERR_ABORTED')) return;
      console.warn(`[TabManager] Failed to load ${targetUrl}:`, err);
    });

    this.broadcastBrowserState();
    return this.toTabInfo(tab);
  }

  public closeTab(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;

    if (tab.settleBaselineTimer) {
      clearTimeout(tab.settleBaselineTimer);
      tab.settleBaselineTimer = null;
    }
    tab.engine.commitVisitBaseline();

    if (this.activeTabId === tabId) {
      this.detachNativeDevToolsFrom(tab);
      this.window.contentView.removeChildView(tab.view);
    }

    const timer = this.telemetryFlushTimers.get(tabId);
    if (timer) {
      clearTimeout(timer);
      this.telemetryFlushTimers.delete(tabId);
    }

    tab.collector.dispose();
    if (!tab.view.webContents.isDestroyed()) {
      tab.view.webContents.close();
    }

    const idx = this.tabOrder.indexOf(tabId);
    this.tabs.delete(tabId);
    if (idx !== -1) this.tabOrder.splice(idx, 1);

    if (this.activeTabId === tabId) {
      this.activeTabId = null;
      if (this.tabOrder.length > 0) {
        const nextId = this.tabOrder[Math.min(idx, this.tabOrder.length - 1)];
        this.switchTab(nextId);
      } else {
        void this.createTab(this.playgroundUrl);
        return;
      }
    }

    this.broadcastBrowserState();
  }

  public switchTab(tabId: string): void {
    const nextTab = this.tabs.get(tabId);
    if (!nextTab) return;

    if (this.activeTabId && this.activeTabId !== tabId) {
      const prevTab = this.tabs.get(this.activeTabId);
      if (prevTab) {
        this.detachNativeDevToolsFrom(prevTab);
        this.window.contentView.removeChildView(prevTab.view);
      }
    }

    this.activeTabId = tabId;

    this.window.contentView.removeChildView(nextTab.view);
    this.window.contentView.addChildView(nextTab.view);
    this.applyViewportBounds();

    if (this.nativeDevToolsOpen) {
      this.attachNativeDevToolsTo(nextTab);
    }

    this.broadcastBrowserState();
    this.pushTelemetryNow(tabId);
  }

  public navigate(tabId: string, rawUrl: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (tab.settleBaselineTimer) {
      clearTimeout(tab.settleBaselineTimer);
      tab.settleBaselineTimer = null;
    }
    const url = normalizeUserUrl(rawUrl);
    tab.url = url;
    tab.isLoading = true;
    tab.engine.resetForNavigation(url);
    tab.collector.clearPendingRequests();
    tab.collector.setPageUrl(url);
    this.broadcastBrowserState();
    this.pushTelemetryNow(tabId);
    void tab.view.webContents.loadURL(url).catch(() => {});
  }

  public goBack(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (tab && tab.view.webContents.navigationHistory.canGoBack()) {
      tab.view.webContents.navigationHistory.goBack();
    }
  }

  public goForward(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (tab && tab.view.webContents.navigationHistory.canGoForward()) {
      tab.view.webContents.navigationHistory.goForward();
    }
  }

  public reload(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    if (tab.settleBaselineTimer) {
      clearTimeout(tab.settleBaselineTimer);
      tab.settleBaselineTimer = null;
    }
    tab.engine.resetForNavigation(tab.url);
    tab.collector.clearPendingRequests();
    this.pushTelemetryNow(tabId);
    tab.view.webContents.reload();
  }

  public updateViewportBounds(bounds: RectBounds): void {
    if (bounds.width <= 0 || bounds.height <= 0) return;
    this.viewportBounds = {
      x: Math.round(bounds.x),
      y: Math.round(bounds.y),
      width: Math.round(bounds.width),
      height: Math.round(bounds.height)
    };
    this.applyViewportBounds();
  }

  public setNativeDevToolsVisible(visible: boolean, bounds?: RectBounds): void {
    if (bounds && bounds.width > 0 && bounds.height > 0) {
      this.nativeDevToolsBounds = {
        x: Math.round(bounds.x),
        y: Math.round(bounds.y),
        width: Math.round(bounds.width),
        height: Math.round(bounds.height)
      };
    }

    this.nativeDevToolsOpen = visible;
    const activeTab = this.activeTabId ? this.tabs.get(this.activeTabId) : null;

    if (!visible) {
      if (activeTab) {
        this.detachNativeDevToolsFrom(activeTab);
      }
      if (this.nativeDevToolsView) {
        this.window.contentView.removeChildView(this.nativeDevToolsView);
      }
      this.broadcastBrowserState();
      return;
    }

    if (activeTab) {
      this.attachNativeDevToolsTo(activeTab);
    }
    this.broadcastBrowserState();
  }

  public async highlightElement(tabId: string, selector: string): Promise<boolean> {
    const tab = this.tabs.get(tabId);
    if (!tab) return false;
    return tab.collector.highlightElement(selector);
  }

  public async getNetworkBody(tabId: string, requestId: string): Promise<NetworkBodyResult> {
    const tab = this.tabs.get(tabId);
    if (!tab) {
      return { requestId, body: '', base64Encoded: false, error: 'Tab not found.' };
    }
    return tab.collector.getNetworkResponseBody(requestId);
  }

  public dismissAnomaly(tabId: string, anomalyId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    tab.engine.dismissAnomaly(anomalyId);
    this.pushTelemetryNow(tabId);
    this.broadcastBrowserState();
  }

  public toggleMuteRule(tabId: string, ruleId: string, scope: 'domain' | 'global' = 'domain'): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    tab.engine.toggleMuteRule(ruleId, scope);
    this.broadcastSettings();
    this.pushTelemetryForAllTabs();
    this.broadcastBrowserState();
  }

  public clearTelemetry(tabId: string): void {
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    tab.engine.resetForNavigation(tab.url);
    tab.collector.clearPendingRequests();
    this.pushTelemetryNow(tabId);
    this.broadcastBrowserState();
  }

  // Settings & Baselines API
  public getSettings(): DebugBrowserSettings {
    return this.settingsStore.getSettings();
  }

  public updateThresholds(patch: Partial<RuleThresholds>): DebugBrowserSettings {
    const updated = this.settingsStore.updateThresholds(patch);
    this.broadcastSettings();
    return updated;
  }

  public resetSettings(): DebugBrowserSettings {
    const updated = this.settingsStore.reset();
    this.broadcastSettings();
    this.pushTelemetryForAllTabs();
    this.broadcastBrowserState();
    return updated;
  }

  public removeMutedRule(ruleId: string, domain?: string): DebugBrowserSettings {
    const updated = this.settingsStore.removeMutedRule(ruleId, domain);
    this.broadcastSettings();
    this.pushTelemetryForAllTabs();
    this.broadcastBrowserState();
    return updated;
  }

  public resetRouteBaseline(routeKey: string): void {
    this.baselineStore.resetRoute(routeKey);
    for (const tab of this.tabs.values()) {
      if (tab.engine.getRouteKey() === routeKey) {
        tab.engine.refreshBaseline();
        this.pushTelemetryNow(tab.id);
      }
    }
    this.broadcastBrowserState();
  }

  public getTabTelemetry(tabId: string): TabTelemetrySnapshot | null {
    const tab = this.tabs.get(tabId);
    return tab ? tab.engine.getSnapshot() : null;
  }

  public getTabMarkdownReport(tabId: string): string {
    const tab = this.tabs.get(tabId);
    return tab ? tab.engine.formatMarkdownReport() : '';
  }

  public getTabHarReport(tabId: string): string {
    const snap = this.getTabTelemetry(tabId);
    return snap ? buildHarJson(snap) : '{}';
  }

  public getBrowserState(): BrowserStatePayload {
    return {
      tabs: this.tabOrder
        .map((id) => this.tabs.get(id))
        .filter((t): t is ManagedTab => t !== undefined)
        .map((t) => this.toTabInfo(t)),
      activeTabId: this.activeTabId,
      playgroundUrl: this.playgroundUrl,
      nativeDevToolsOpen: this.nativeDevToolsOpen
    };
  }

  public dispose(): void {
    for (const timer of this.telemetryFlushTimers.values()) {
      clearTimeout(timer);
    }
    this.telemetryFlushTimers.clear();
    for (const tab of this.tabs.values()) {
      if (tab.settleBaselineTimer) clearTimeout(tab.settleBaselineTimer);
      tab.engine.commitVisitBaseline();
      tab.collector.dispose();
    }
    this.tabs.clear();
  }

  private attachNativeDevToolsTo(tab: ManagedTab): void {
    if (!this.nativeDevToolsView || this.nativeDevToolsView.webContents.isDestroyed()) {
      this.nativeDevToolsView = new WebContentsView();
    }

    this.window.contentView.removeChildView(this.nativeDevToolsView);
    this.window.contentView.addChildView(this.nativeDevToolsView);
    this.nativeDevToolsView.setBounds(this.nativeDevToolsBounds);

    try {
      tab.view.webContents.setDevToolsWebContents(this.nativeDevToolsView.webContents);
      if (!tab.view.webContents.isDevToolsOpened()) {
        tab.view.webContents.openDevTools({ mode: 'detach' });
      }
    } catch (err) {
      console.warn('[TabManager] Failed to dock Native DevTools:', err);
    }
  }

  private detachNativeDevToolsFrom(tab: ManagedTab): void {
    try {
      if (!tab.view.webContents.isDestroyed() && tab.view.webContents.isDevToolsOpened()) {
        tab.view.webContents.closeDevTools();
      }
    } catch {
      // Ignore closeDevTools error
    }
  }

  private applyViewportBounds(): void {
    if (!this.activeTabId) return;
    const active = this.tabs.get(this.activeTabId);
    if (!active) return;
    active.view.setBounds(this.viewportBounds);
  }

  private bindWebContentsEvents(tab: ManagedTab): void {
    const wc = tab.view.webContents;

    wc.setWindowOpenHandler(({ url }) => {
      if (url && url !== 'about:blank') {
        void this.createTab(url);
      }
      return { action: 'deny' };
    });

    wc.on('did-start-navigation', (_event, url, isInPlace, isMainFrame) => {
      if (isMainFrame && !isInPlace && url !== 'about:blank') {
        if (tab.settleBaselineTimer) {
          clearTimeout(tab.settleBaselineTimer);
          tab.settleBaselineTimer = null;
        }
        tab.url = url;
        tab.isLoading = true;
        tab.engine.resetForNavigation(url);
        tab.collector.clearPendingRequests();
        tab.collector.setPageUrl(url);
        this.broadcastBrowserState();
        this.pushTelemetryNow(tab.id);
      }
    });

    wc.on('did-start-loading', () => {
      tab.isLoading = true;
      this.broadcastBrowserState();
    });

    wc.on('did-stop-loading', () => {
      tab.isLoading = false;
      tab.url = wc.getURL() || tab.url;
      tab.title = wc.getTitle() || tab.url;
      void tab.collector.injectObserverIntoCurrentPage();
      this.broadcastBrowserState();

      // Commit baseline sample once page settles (~4.5s after load) so future visits compare cleanly
      if (tab.settleBaselineTimer) clearTimeout(tab.settleBaselineTimer);
      tab.settleBaselineTimer = setTimeout(() => {
        tab.settleBaselineTimer = null;
        tab.engine.commitVisitBaseline();
      }, 4500);
    });

    wc.on('page-title-updated', (_event, title) => {
      tab.title = title || tab.url;
      this.broadcastBrowserState();
    });

    wc.on('did-navigate-in-page', (_event, url, isMainFrame) => {
      if (isMainFrame) {
        tab.url = url;
        tab.engine.setPageUrl(url);
        tab.collector.setPageUrl(url);
        this.broadcastBrowserState();
      }
    });

    wc.on('did-fail-load', (_event, errorCode, errorDescription, validatedURL, isMainFrame) => {
      if (isMainFrame && errorCode !== -3) {
        tab.isLoading = false;
        tab.engine.ingest({
          type: 'network_failed',
          timestamp: Date.now(),
          requestId: `main-nav-${Date.now()}`,
          url: validatedURL || tab.url,
          method: 'GET',
          resourceType: 'Document',
          errorText: `${errorDescription} (${errorCode})`
        });
        this.pushTelemetryNow(tab.id);
        this.broadcastBrowserState();
      }
    });
  }

  private scheduleTelemetryPush(tabId: string): void {
    if (this.telemetryFlushTimers.has(tabId)) return;
    const timer = setTimeout(() => {
      this.telemetryFlushTimers.delete(tabId);
      this.pushTelemetryNow(tabId);
      this.broadcastBrowserState();
    }, 80);
    this.telemetryFlushTimers.set(tabId, timer);
  }

  private pushTelemetryNow(tabId: string): void {
    if (this.shellView.webContents.isDestroyed()) return;
    const tab = this.tabs.get(tabId);
    if (!tab) return;
    this.shellView.webContents.send(IPC_CHANNELS.TELEMETRY_UPDATED, tab.engine.getSnapshot());
  }

  private pushTelemetryForAllTabs(): void {
    for (const id of this.tabs.keys()) {
      this.pushTelemetryNow(id);
    }
  }

  private broadcastBrowserState(): void {
    if (this.shellView.webContents.isDestroyed()) return;
    this.shellView.webContents.send(IPC_CHANNELS.BROWSER_STATE_CHANGED, this.getBrowserState());
  }

  private broadcastSettings(): void {
    if (this.shellView.webContents.isDestroyed()) return;
    this.shellView.webContents.send(IPC_CHANNELS.SETTINGS_CHANGED, this.settingsStore.getSettings());
  }

  private toTabInfo(tab: ManagedTab): TabInfo {
    const snap = tab.engine.getSnapshot();
    const wc = tab.view.webContents;
    const canGoBack = !wc.isDestroyed() && wc.navigationHistory.canGoBack();
    const canGoForward = !wc.isDestroyed() && wc.navigationHistory.canGoForward();

    return {
      id: tab.id,
      title: tab.title || tab.url || 'New Tab',
      url: tab.url,
      isLoading: tab.isLoading,
      canGoBack,
      canGoForward,
      healthScore: snap.health.score,
      criticalCount: snap.health.countsBySeverity.critical,
      activeAnomalyCount: snap.health.totalActive
    };
  }
}
