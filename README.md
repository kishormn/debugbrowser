# DebugBrowser

A Chromium-based developer web browser (built with **Electron**, **Chrome DevTools Protocol**, **React**, and **TypeScript**) that renders any live web page on the left while automatically opening an **intelligent diagnostics & anomaly detection panel** on the right by default.

## Key Features

- **Always-On Right Diagnostics Panel:** Resizable split-pane view (`Ctrl/Cmd+Shift+I` to toggle) displaying live anomalies, Console, Network, Core Web Vitals, and a one-click docked **Native Chromium DevTools** tab.
- **Deep CDP Telemetry + Isolated Page Observer:** Automatically attaches Chromium's `webContents.debugger` (`Runtime`, `Log`, `Network`, `Page`, `Performance`, `DOM`, `Overlay`) alongside an isolated-world observer for CLS, LCP, Long Tasks, broken images, and accessibility audits without mutating the target page's `window`.
- **Deterministic Anomaly & Correlation Engine (20 Rules):**
  - **Runtime:** Uncaught exceptions, unhandled promise rejections, console error storm escalation (`≥ 5` errors in 2s).
  - **Network:** HTTP 5xx/4xx errors, failed connections, slow requests (TTFB > 800ms / total > 1500ms), oversized payloads (> 1 MB), duplicate API request bursts (`≥ 3` identical fetches in 2s).
  - **Cross-Domain Root-Cause Correlation:** Merges `Network.loadingFailed (CORS)` + Chromium `Log.entryAdded` + `Runtime TypeError: Failed to fetch` into a single unified **CORS Request Blocked** card.
  - **Performance:** CLS spikes, slow LCP, Main-Thread Long Tasks, DOM node bloat, and sustained JS heap growth.
  - **Security, Assets & Accessibility:** Mixed content, CSP violations, broken images (`naturalWidth === 0`), missing `alt`, unlabeled interactive controls, missing `<title>`/`<html lang>`, and duplicate element IDs.
- **Actionable Remediation & Highlighting:** Every anomaly includes likely cause, suggested fix, live **Page Health Score (0–100)**, one-click **Highlight on Page** via CDP Overlay, mute/dismiss controls, and Markdown/JSON report export.
- **Built-in Anomaly Playground:** Starts on a local interactive test bench so you can trigger and verify every detector immediately.

## Getting Started

```bash
npm install
npm run dev
```

### Scripts

- `npm run dev` — Launch DebugBrowser in development mode with hot reload
- `npm run build` — Build Main, Preload, and Renderer production bundles
- `npm start` — Run the production build via `electron-vite preview`
- `npm run typecheck` — Run strict TypeScript checking across all targets
- `npm test` — Run the Vitest unit test suite for rules, correlation, and health scoring
