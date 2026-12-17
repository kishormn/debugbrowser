import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  BrowserStatePayload,
  RectBounds,
  RightPanelTab,
  TabTelemetrySnapshot
} from '../shared/types';
import { RightPanel } from './components/RightPanel';
import { TopBar } from './components/TopBar';

const DEFAULT_PANEL_WIDTH = 450;
const MIN_PANEL_WIDTH = 320;
const MAX_PANEL_WIDTH = 760;

export const App: React.FC = () => {
  const [browserState, setBrowserState] = useState<BrowserStatePayload>({
    tabs: [],
    activeTabId: null,
    playgroundUrl: '',
    nativeDevToolsOpen: false
  });
  const [telemetryByTab, setTelemetryByTab] = useState<Record<string, TabTelemetrySnapshot>>({});
  // Right panel is open by default as a core feature of DebugBrowser
  const [panelOpen, setPanelOpen] = useState(true);
  const [panelWidth, setPanelWidth] = useState(DEFAULT_PANEL_WIDTH);
  const [activePanelTab, setActivePanelTab] = useState<RightPanelTab>('anomalies');
  const [isDraggingSplitter, setIsDraggingSplitter] = useState(false);

  const viewportSlotRef = useRef<HTMLDivElement | null>(null);

  // Hydrate initial state and subscribe to Main process pushes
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

    const unsubState = window.debugBrowser.onBrowserState((state) => {
      setBrowserState(state);
    });

    const unsubTelemetry = window.debugBrowser.onTelemetryUpdate((snap) => {
      setTelemetryByTab((prev) => ({ ...prev, [snap.tabId]: snap }));
    });

    const unsubShortcut = window.debugBrowser.onShortcutTogglePanel(() => {
      setPanelOpen((prev) => !prev);
    });

    return () => {
      mounted = false;
      unsubState();
      unsubTelemetry();
      unsubShortcut();
    };
  }, []);

  // Fetch telemetry when switching tabs if not yet cached
  useEffect(() => {
    const activeId = browserState.activeTabId;
    if (!activeId) return;
    void window.debugBrowser.getTabTelemetry(activeId).then((snap) => {
      if (snap) {
        setTelemetryByTab((prev) => ({ ...prev, [snap.tabId]: snap }));
      }
    });
  }, [browserState.activeTabId]);

  // Keep left Chromium page WebContentsView perfectly aligned with #viewport-slot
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

  // Hide Native DevTools overlay whenever panel closes or user switches away from DevTools tab
  useEffect(() => {
    if (!panelOpen || activePanelTab !== 'devtools') {
      void window.debugBrowser.setNativeDevToolsVisible(false);
    }
  }, [panelOpen, activePanelTab]);

  // Smooth drag resizing for the right panel splitter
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

  const handleDevToolsBoundsChange = useCallback((bounds: RectBounds) => {
    void window.debugBrowser.setNativeDevToolsVisible(true, bounds);
  }, []);

  const activeId = browserState.activeTabId;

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
        {/* Left Viewport Slot: Electron positions the active tab WebContentsView directly over this rect */}
        <div
          ref={viewportSlotRef}
          id="viewport-slot"
          className="flex-1 min-w-[320px] h-full bg-[#090d16] relative"
        />

        {/* Draggable Split Handle + Right Diagnostics Panel (Open by Default) */}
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
              onSelectPanelTab={setActivePanelTab}
              onHighlightElement={(selector) => {
                if (activeId) void window.debugBrowser.highlightElement(activeId, selector);
              }}
              onDismissAnomaly={(anomalyId) => {
                if (activeId) void window.debugBrowser.dismissAnomaly(activeId, anomalyId);
              }}
              onToggleMuteRule={(ruleId) => {
                if (activeId) void window.debugBrowser.toggleMuteRule(activeId, ruleId);
              }}
              onClearTelemetry={() => {
                if (activeId) void window.debugBrowser.clearTelemetry(activeId);
              }}
              onExportReport={(format) => {
                if (activeId) void window.debugBrowser.exportReport(activeId, format);
              }}
              onDevToolsBoundsChange={handleDevToolsBoundsChange}
            />
          </>
        )}

        {/* Transparent overlay while dragging so the embedded WebContentsView doesn't steal mousemove events */}
        {isDraggingSplitter && <div className="fixed inset-0 z-50 cursor-col-resize" />}
      </main>
    </div>
  );
};
