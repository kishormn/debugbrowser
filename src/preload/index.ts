import { contextBridge, ipcRenderer } from 'electron';
import { IPC_CHANNELS } from '../shared/channels';
import type {
  BrowserStatePayload,
  DebugBrowserAPI,
  RectBounds,
  TabInfo,
  TabTelemetrySnapshot
} from '../shared/types';

const api: DebugBrowserAPI = {
  getInitialState: () => ipcRenderer.invoke(IPC_CHANNELS.GET_INITIAL_STATE),
  getTabTelemetry: (tabId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.GET_TAB_TELEMETRY, tabId),
  createTab: (url?: string): Promise<TabInfo> =>
    ipcRenderer.invoke(IPC_CHANNELS.CREATE_TAB, url),
  closeTab: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.CLOSE_TAB, tabId),
  switchTab: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.SWITCH_TAB, tabId),
  navigate: (tabId: string, url: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.NAVIGATE, tabId, url),
  goBack: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.GO_BACK, tabId),
  goForward: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.GO_FORWARD, tabId),
  reload: (tabId: string) => ipcRenderer.invoke(IPC_CHANNELS.RELOAD, tabId),
  openPlayground: () => ipcRenderer.invoke(IPC_CHANNELS.OPEN_PLAYGROUND),

  updateViewportBounds: (bounds: RectBounds) => {
    ipcRenderer.send(IPC_CHANNELS.UPDATE_VIEWPORT_BOUNDS, bounds);
  },
  setNativeDevToolsVisible: (visible: boolean, bounds?: RectBounds) =>
    ipcRenderer.invoke(IPC_CHANNELS.SET_NATIVE_DEVTOOLS, visible, bounds),

  highlightElement: (tabId: string, selector: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.HIGHLIGHT_ELEMENT, tabId, selector),
  dismissAnomaly: (tabId: string, anomalyId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.DISMISS_ANOMALY, tabId, anomalyId),
  toggleMuteRule: (tabId: string, ruleId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.TOGGLE_MUTE_RULE, tabId, ruleId),
  clearTelemetry: (tabId: string) =>
    ipcRenderer.invoke(IPC_CHANNELS.CLEAR_TELEMETRY, tabId),
  exportReport: (tabId: string, format: 'markdown' | 'json') =>
    ipcRenderer.invoke(IPC_CHANNELS.EXPORT_REPORT, tabId, format),

  onBrowserState: (callback: (state: BrowserStatePayload) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: BrowserStatePayload) => {
      callback(payload);
    };
    ipcRenderer.on(IPC_CHANNELS.BROWSER_STATE_CHANGED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.BROWSER_STATE_CHANGED, listener);
  },
  onTelemetryUpdate: (callback: (snapshot: TabTelemetrySnapshot) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, snapshot: TabTelemetrySnapshot) => {
      callback(snapshot);
    };
    ipcRenderer.on(IPC_CHANNELS.TELEMETRY_UPDATED, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.TELEMETRY_UPDATED, listener);
  },
  onShortcutTogglePanel: (callback: () => void) => {
    const listener = () => callback();
    ipcRenderer.on(IPC_CHANNELS.SHORTCUT_TOGGLE_PANEL, listener);
    return () => ipcRenderer.removeListener(IPC_CHANNELS.SHORTCUT_TOGGLE_PANEL, listener);
  }
};

contextBridge.exposeInMainWorld('debugBrowser', api);
