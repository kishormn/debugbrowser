# DebugBrowser

A Chromium-based developer web browser (built with **Electron**, **Chrome DevTools Protocol**, **React**, and **TypeScript**) that renders any live web page on the left while automatically opening an **intelligent diagnostics & anomaly detection panel** on the right by default.

## Key Features

- **Always-On Right Diagnostics Panel:** Resizable split-pane view (`Ctrl/Cmd+Shift+I` to toggle) displaying live **Anomalies**, **Console**, **Network**, **Vitals**, **Rules/Settings**, and a one-click docked **Native Chromium DevTools** tab.
- **Deep CDP Telemetry + Isolated Page Observer:** Automatically attaches Chromium's `webContents.debugger` (`Runtime`, `Log`, `Network`, `Page`, `Performance`, `Debugger`, plus lazy `DOM`/`Overlay`) alongside an isolated-world observer for CLS, LCP, Long Tasks, broken images, and accessibility audits without mutating the target page's `window`.
- **Deterministic Anomaly, Correlation & Regression Engine (23 Rules):**
  - **Runtime & Source Maps:** Uncaught exceptions, unhandled promise rejections, console error storm escalation (`≥ 5` errors in 2s), and automatic **Source Map v3** VLQ stack trace resolution with original source code snippets.
  - **Network & HAR 1.2:** HTTP 5xx/4xx errors, failed connections, slow requests, oversized payloads, duplicate API bursts, clickable **Headers / Payload / Response Body** inspector via CDP `Network.getResponseBody`, and one-click **HAR 1.2 (`.har`)** export.
  - **Cross-Domain Root-Cause Correlation:** Merges `Network.loadingFailed (CORS)` + Chromium `Log.entryAdded` + `Runtime TypeError: Failed to fetch` into a single unified **CORS Request Blocked** card.
  - **Performance & Baseline Regression Tracking:** CLS, LCP, Main-Thread Long Tasks, DOM node bloat, sustained JS heap growth, and persistent cross-visit **Route Baselines** flagging latency, page weight, and DOM regressions vs. prior visits.
  - **Security, Assets & Accessibility:** Mixed content, CSP violations, broken images (`naturalWidth === 0`), missing `alt`, unlabeled interactive controls, missing `<title>`/`<html lang>`, and duplicate element IDs.
- **Persisted Rule Configuration & Per-Domain Muting:** Edit any latency, payload, vital, or regression threshold in the **Rules** tab and mute noisy rules per domain or globally (persisted in Electron `userData`).
- **Actionable Remediation & Highlighting:** Every anomaly includes likely cause, suggested fix, live **Page Health Score (0–100)**, one-click **Highlight on Page** via CDP Overlay, and Markdown/JSON/HAR export.
- **Built-in Anomaly Playground:** Starts on a local interactive test bench (including a minified bundle with Source Map v3 and a non-CORS server) so you can trigger and verify every detector immediately.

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
- `npm test` — Run the Vitest unit test suite (rules, correlation, Source Maps, persistence, baselines, HAR)
