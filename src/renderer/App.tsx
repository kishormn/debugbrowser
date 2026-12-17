import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BrowserStatePayload,
  DebugBrowserSettings,
  NetworkBodyResult,
  RectBounds,
  RightPanelTab,
  RuleThresholds,
  TabTelemetrySnapshot
} from '../shared/types';
import { RightPanel } from './components/RightPanel';
import { TopBar } from './components/TopBar';

const DEFAULT_PANEL_WIDTH = 460;
const MIN_PANEL_WIDTH = 340;
const MAX_PANEL_WIDTH = 780;

export const App: React.FC = () => {
  const [browserState, setBrowserState] = useState<BrowserStatePayload>({
    tabs: [],
    activeTabId: null,
    playgroundUrl: '',
    nativeDevToolsOpen: false
  });
  const [telemetryByTab, setTelemetryByTab] = useState<Record<string, TabTelemetrySnapshot>>({});
  const [settings, setSettings] = useState<DebugBrowserSettings | null>(null);
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL_WIDTH);
  const [activePanelTab, setActivePanelTab] = useState<RightPanelTab>('anomalies');
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);

  const viewportSlotRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let mounted = true;

    void window.debugBrowser.getInitialState().then(async (state) => {
      if (!mounted) return;
      setBrowserState(state);
      if (state.activeTabId) {
        const snap = await window.debugBrowser.getTabTelemetry(state.activeTabId);
        if (mounted && snap) {
          setTelemetryByTab((prev) => ({ ...prev, [snap.tabId]: snap }));
        }
      }
    });

    void window.debugBrowser.getSettings().then((s) => {
      if (mounted) setSettings(s);
    });

    const unsubState = window.debugBrowser.onBrowserState((state) => {
      setBrowserState(state);
    });

    const unsubTelemetry = window.debugBrowser.onTelemetryUpdate((snap) => {
      setTelemetryByTab((prev) => ({ ...prev, [snap.tabId]: snap }));
    });

    const unsubSettings = window.debugBrowser.onSettingsChanged((nextSettings) => {
      setSettings(nextSettings);
    });

    const unsubShortcut = window.debugBrowser.onShortcutTogglePanel(() => {
      setPanelOpen((prev) => !prev);
    });

    return () => {
      mounted = false;
      unsubState();
      unsubTelemetry();
      unsubSettings();
      unsubShortcut();
    };
  }, []);

  useEffect(() => {
    const activeId = browserState.activeTabId;
    if (!activeId) return;
    void window.debugBrowser.getTabTelemetry(activeId).then((snap) => {
      if (snap) {
        setTelemetryByTab((prev) => ({ ...prev, [snap.tabId]: snap }));
      }
    });
  }, [browserState.activeTabId]);

  useEffect(() => {
    const el = viewportSlotRef.current;
    if (!el) return;

    const syncBounds = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        window.debugBrowser.updateViewportBounds({
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height
        });
      }
    };

    syncBounds();
    const ro = new ResizeObserver(syncBounds);
    ro.observe(el);
    window.addEventListener('resize', syncBounds);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', syncBounds);
    };
  }, [panelOpen, panelWidth]);

  useEffect(() => {
    if (!panelOpen || activePanelTab !== 'devtools') {
      void window.debugBrowser.setNativeDevToolsVisible(false);
    }
  }, [panelOpen, activePanelTab]);

  useEffect(() => {
    if (!isDraggingSplitter) return;

    const onMouseMove = (e: MouseEvent) => {
      const nextWidth = Math.min(
        MAX_PANEL_WIDTH,
        Math.max(MIN_PANEL_WIDTH, window.innerWidth - e.clientX)
      );
      setPanelWidth(nextWidth);
    };

    const onMouseUp = () => {
      setIsDraggingSplitter(false);
    };

    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    return () => {
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
    };
  }, [isDraggingSplitter]);

  const activeTab = useMemo(
    () => browserState.tabs.find((t) => t.id === browserState.activeTabId) ?? null,
    [browserState]
  );

  const activeTelemetry = browserState.activeTabId
    ? telemetryByTab[browserState.activeTabId] ?? null
    : null;

  const activeId = browserState.activeTabId;

  const handleDevToolsBoundsChange = useCallback((bounds: RectBounds) => {
    void window.debugBrowser.setNativeDevToolsVisible(true, bounds);
  }, []);

  const handleFetchNetworkBody = useCallback(
    async (requestId: string): Promise<NetworkBodyResult> => {
      if (!activeId) {
        return { requestId, body: '', base64Encoded: false, error: 'No active tab.' };
      }
      return window.debugBrowser.getNetworkBody(activeId, requestId);
    },
    [activeId]
  );

  const handleUpdateThresholds = useCallback(async (patch: Partial<RuleThresholds>) => {
    const updated = await window.debugBrowser.updateThresholds(patch);
    setSettings(updated);
  }, []);

  const handleResetSettings = useCallback(async () => {
    const updated = await window.debugBrowser.resetSettings();
    setSettings(updated);
  }, []);

  const handleRemoveMutedRule = useCallback(async (ruleId: string, domain?: string) => {
    const updated = await window.debugBrowser.removeMutedRule(ruleId, domain);
    setSettings(updated);
  }, []);

  return (
    <div className="flex flex-col h-screen w-screen bg-[#090d16] overflow-hidden">
      <TopBar
        tabs={browserState.tabs}
        activeTab={activeTab}
        health={activeTelemetry?.health ?? null}
        panelOpen={panelOpen}
        onSelectTab={(id) => void window.debugBrowser.switchTab(id)}
        onCreateTab={() => void window.debugBrowser.createTab()}
        onCloseTab={(id) => void window.debugBrowser.closeTab(id)}
        onNavigate={(url) => {
          if (activeId) void window.debugBrowser.navigate(activeId, url);
        }}
        onGoBack={() => {
          if (activeId) void window.debugBrowser.goBack(activeId);
        }}
        onGoForward={() => {
          if (activeId) void window.debugBrowser.goForward(activeId);
        }}
        onReload={() => {
          if (activeId) void window.debugBrowser.reload(activeId);
        }}
        onOpenPlayground={() => void window.debugBrowser.openPlayground()}
        onTogglePanel={() => setPanelOpen((prev) => !prev)}
      />

      <main className="flex flex-1 min-h-0 relative">
        <div
          ref={viewportSlotRef}
          id="viewport-slot"
          className="flex-1 min-w-[320px] h-full bg-[#090d16] relative"
        />

        {panelOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize diagnostics panel"
              onMouseDown={() => setIsDraggingSplitter(true)}
              className={`w-1.5 cursor-col-resize shrink-0 transition-colors ${
                isDraggingSplitter ? 'bg-sky-500' : 'bg-slate-800/80 hover:bg-sky-500/70'
              }`}
            />

            <RightPanel
              width={panelWidth}
              activePanelTab={activePanelTab}
              telemetry={activeTelemetry}
              settings={settings}
              onSelectPanelTab={setActivePanelTab}
              onHighlightElement={(selector) => {
                if (activeId) void window.debugBrowser.highlightElement(activeId, selector);
              }}
              onDismissAnomaly={(anomalyId) => {
                if (activeId) void window.debugBrowser.dismissAnomaly(activeId, anomalyId);
              }}
              onToggleMuteRule={(ruleId, scope) => {
                if (activeId) void window.debugBrowser.toggleMuteRule(activeId, ruleId, scope);
              }}
              onClearTelemetry={() => {
                if (activeId) void window.debugBrowser.clearTelemetry(activeId);
              }}
              onFetchNetworkBody={handleFetchNetworkBody}
              onExportReport={(format) => {
                if (activeId) void window.debugBrowser.exportReport(activeId, format);
              }}
              onUpdateThresholds={handleUpdateThresholds}
              onResetSettings={handleResetSettings}
              onRemoveMutedRule={handleRemoveMutedRule}
              onResetRouteBaseline={(routeKey) => {
                void window.debugBrowser.resetRouteBaseline(routeKey);
              }}
              onDevToolsBoundsChange={handleDevToolsBoundsChange}
            />
          </>
        )}

        {isDraggingSplitter && <div className="fixed inset-0 z-50 cursor-col-resize" />}
      </main>
    </div>
  );
};
