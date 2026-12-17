import { dialog, ipcMain } from 'electron';
import fs from 'fs/promises';
import { IPC_CHANNELS } from '../shared/channels';
import type { RectBounds, RuleThresholds } from '../shared/types';
import type { TabManager } from './tabManager';

export function registerIpcHandlers(tabManager: TabManager): void {
  ipcMain.handle(IPC_CHANNELS.GET_INITIAL_STATE, () => tabManager.getBrowserState());

  ipcMain.handle(IPC_CHANNELS.GET_TAB_TELEMETRY, (_event, tabId: string) =>
    tabManager.getTabTelemetry(tabId)
  );

  ipcMain.handle(IPC_CHANNELS.CREATE_TAB, (_event, url?: string) => tabManager.createTab(url));

  ipcMain.handle(IPC_CHANNELS.CLOSE_TAB, (_event, tabId: string) => {
    tabManager.closeTab(tabId);
  });

  ipcMain.handle(IPC_CHANNELS.SWITCH_TAB, (_event, tabId: string) => {
    tabManager.switchTab(tabId);
  });

  ipcMain.handle(IPC_CHANNELS.NAVIGATE, (_event, tabId: string, url: string) => {
    tabManager.navigate(tabId, url);
  });

  ipcMain.handle(IPC_CHANNELS.GO_BACK, (_event, tabId: string) => {
    tabManager.goBack(tabId);
  });

  ipcMain.handle(IPC_CHANNELS.GO_FORWARD, (_event, tabId: string) => {
    tabManager.goForward(tabId);
  });

  ipcMain.handle(IPC_CHANNELS.RELOAD, (_event, tabId: string) => {
    tabManager.reload(tabId);
  });

  ipcMain.handle(IPC_CHANNELS.OPEN_PLAYGROUND, async () => {
    await tabManager.createTab(tabManager.getPlaygroundUrl());
  });

  ipcMain.on(IPC_CHANNELS.UPDATE_VIEWPORT_BOUNDS, (_event, bounds: RectBounds) => {
    tabManager.updateViewportBounds(bounds);
  });

  ipcMain.handle(
    IPC_CHANNELS.SET_NATIVE_DEVTOOLS,
    (_event, visible: boolean, bounds?: RectBounds) => {
      tabManager.setNativeDevToolsVisible(visible, bounds);
    }
  );

  ipcMain.handle(IPC_CHANNELS.HIGHLIGHT_ELEMENT, (_event, tabId: string, selector: string) =>
    tabManager.highlightElement(tabId, selector)
  );

  ipcMain.handle(IPC_CHANNELS.DISMISS_ANOMALY, (_event, tabId: string, anomalyId: string) => {
    tabManager.dismissAnomaly(tabId, anomalyId);
  });

  ipcMain.handle(
    IPC_CHANNELS.TOGGLE_MUTE_RULE,
    (_event, tabId: string, ruleId: string, scope: 'domain' | 'global' = 'domain') => {
      tabManager.toggleMuteRule(tabId, ruleId, scope);
    }
  );

  ipcMain.handle(IPC_CHANNELS.CLEAR_TELEMETRY, (_event, tabId: string) => {
    tabManager.clearTelemetry(tabId);
  });

  ipcMain.handle(IPC_CHANNELS.GET_NETWORK_BODY, (_event, tabId: string, requestId: string) =>
    tabManager.getNetworkBody(tabId, requestId)
  );

  ipcMain.handle(
    IPC_CHANNELS.EXPORT_REPORT,
    async (_event, tabId: string, format: 'markdown' | 'json' | 'har') => {
      const content =
        format === 'markdown'
          ? tabManager.getTabMarkdownReport(tabId)
          : format === 'har'
            ? tabManager.getTabHarReport(tabId)
            : JSON.stringify(tabManager.getTabTelemetry(tabId), null, 2);

      const ext = format === 'markdown' ? 'md' : format === 'har' ? 'har' : 'json';
      const filterMap = {
        markdown: { name: 'Markdown', extensions: ['md'] },
        json: { name: 'JSON', extensions: ['json'] },
        har: { name: 'HTTP Archive (HAR 1.2)', extensions: ['har'] }
      };

      const result = await dialog.showSaveDialog({
        title: `Export DebugBrowser ${format.toUpperCase()} Report`,
        defaultPath: `debugbrowser-${format === 'har' ? 'network' : 'report'}-${Date.now()}.${ext}`,
        filters: [filterMap[format]]
      });

      if (result.canceled || !result.filePath) {
        return { saved: false, content };
      }

      await fs.writeFile(result.filePath, content, 'utf-8');
      return { saved: true, path: result.filePath, content };
    }
  );

  // Phase 2 Settings & Baselines handlers
  ipcMain.handle(IPC_CHANNELS.GET_SETTINGS, () => tabManager.getSettings());

  ipcMain.handle(IPC_CHANNELS.UPDATE_THRESHOLDS, (_event, patch: Partial<RuleThresholds>) =>
    tabManager.updateThresholds(patch)
  );

  ipcMain.handle(IPC_CHANNELS.RESET_SETTINGS, () => tabManager.resetSettings());

  ipcMain.handle(IPC_CHANNELS.REMOVE_MUTED_RULE, (_event, ruleId: string, domain?: string) =>
    tabManager.removeMutedRule(ruleId, domain)
  );

  ipcMain.handle(IPC_CHANNELS.RESET_ROUTE_BASELINE, (_event, routeKey: string) => {
    tabManager.resetRouteBaseline(routeKey);
  });
}
