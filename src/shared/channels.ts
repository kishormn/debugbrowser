export const IPC_CHANNELS = {
  // Invoke (request/response)
  GET_INITIAL_STATE: 'browser:get-initial-state',
  GET_TAB_TELEMETRY: 'browser:get-tab-telemetry',
  CREATE_TAB: 'tab:create',
  CLOSE_TAB: 'tab:close',
  SWITCH_TAB: 'tab:switch',
  NAVIGATE: 'tab:navigate',
  GO_BACK: 'tab:go-back',
  GO_FORWARD: 'tab:go-forward',
  RELOAD: 'tab:reload',
  OPEN_PLAYGROUND: 'tab:open-playground',
  SET_NATIVE_DEVTOOLS: 'layout:set-native-devtools',
  HIGHLIGHT_ELEMENT: 'diagnostics:highlight-element',
  DISMISS_ANOMALY: 'diagnostics:dismiss-anomaly',
  TOGGLE_MUTE_RULE: 'diagnostics:toggle-mute-rule',
  CLEAR_TELEMETRY: 'diagnostics:clear-telemetry',
  EXPORT_REPORT: 'diagnostics:export-report',

  // Send (fire-and-forget from renderer)
  UPDATE_VIEWPORT_BOUNDS: 'layout:update-viewport-bounds',

  // Events (main -> renderer)
  BROWSER_STATE_CHANGED: 'event:browser-state-changed',
  TELEMETRY_UPDATED: 'event:telemetry-updated',
  SHORTCUT_TOGGLE_PANEL: 'event:shortcut-toggle-panel'
} as const;
