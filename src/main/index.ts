import { app, BaseWindow, Menu, WebContentsView } from 'electron';
import path from 'path';
import { IPC_CHANNELS } from '../shared/channels';
import { registerIpcHandlers } from './ipcHandlers';
import { PlaygroundServer } from './playgroundServer';
import { TabManager } from './tabManager';

const isSmokeTest = process.env.DEBUGBROWSER_SMOKE_TEST === '1';

let mainWindow: BaseWindow | null = null;
let playgroundServer: PlaygroundServer | null = null;
let tabManager: TabManager | null = null;

function createAppMenu(shellView: WebContentsView): void {
  const template: Electron.MenuItemConstructorOptions[] = [
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' as const }] : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'New Tab',
          accelerator: 'CmdOrCtrl+T',
          click: () => {
            void tabManager?.createTab();
          }
        },
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        {
          label: 'Toggle Diagnostics Panel',
          accelerator: 'CmdOrCtrl+Shift+I',
          click: () => {
            if (!shellView.webContents.isDestroyed()) {
              shellView.webContents.send(IPC_CHANNELS.SHORTCUT_TOGGLE_PANEL);
            }
          }
        },
        {
          label: 'Reload Active Tab',
          accelerator: 'CmdOrCtrl+R',
          click: () => {
            const state = tabManager?.getBrowserState();
            if (state?.activeTabId) {
              tabManager?.reload(state.activeTabId);
            }
          }
        }
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

async function createMainWindow(): Promise<void> {
  playgroundServer = new PlaygroundServer();
  const playgroundUrl = await playgroundServer.start();

  mainWindow = new BaseWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    title: 'DebugBrowser',
    backgroundColor: '#090d16',
    show: true
  });

  const shellView = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  mainWindow.contentView.addChildView(shellView);

  const syncShellBounds = (): void => {
    if (!mainWindow) return;
    const contentBounds = mainWindow.getContentBounds();
    shellView.setBounds({
      x: 0,
      y: 0,
      width: contentBounds.width,
      height: contentBounds.height
    });
  };
  syncShellBounds();
  mainWindow.on('resize', syncShellBounds);

  tabManager = new TabManager(mainWindow, shellView, playgroundUrl);
  registerIpcHandlers(tabManager);
  createAppMenu(shellView);

  const rendererUrl = process.env['ELECTRON_RENDERER_URL'];
  if (rendererUrl) {
    await shellView.webContents.loadURL(rendererUrl);
  } else {
    await shellView.webContents.loadFile(path.join(__dirname, '../renderer/index.html'));
  }

  const initialUrl = isSmokeTest ? `${playgroundUrl}?autorun=1` : playgroundUrl;
  const initialTab = await tabManager.createTab(initialUrl);

  if (isSmokeTest) {
    setTimeout(() => {
      const snap = tabManager?.getTabTelemetry(initialTab.id);
      if (!snap) {
        console.error('[SMOKE] Missing telemetry snapshot');
        app.exit(1);
        return;
      }
      const ruleIds = Array.from(new Set(snap.anomalies.map((a) => a.ruleId))).sort();
      console.log(
        JSON.stringify(
          {
            smoke: 'ok',
            url: snap.url,
            healthScore: snap.health.score,
            grade: snap.health.grade,
            anomalyCount: snap.anomalies.length,
            consoleCount: snap.consoleEntries.length,
            networkCount: snap.networkEntries.length,
            detectedRules: ruleIds
          },
          null,
          2
        )
      );
      app.exit(snap.anomalies.length >= 4 ? 0 : 1);
    }, 3800);
  }

  mainWindow.on('closed', () => {
    tabManager?.dispose();
    playgroundServer?.stop();
    mainWindow = null;
  });
}

app.whenReady().then(() => {
  createMainWindow().catch((err) => {
    console.error('[DebugBrowser] Startup error:', err);
    if (isSmokeTest) app.exit(1);
  });
});

app.on('window-all-closed', () => {
  playgroundServer?.stop();
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
