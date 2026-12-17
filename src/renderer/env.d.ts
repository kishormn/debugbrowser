import type { DebugBrowserAPI } from '../shared/types';

declare global {
  interface Window {
    debugBrowser: DebugBrowserAPI;
  }
}

export {};
