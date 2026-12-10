import type { DesktopBridge } from "../shared/desktop.ts";

declare global {
  interface Window {
    prMonitor?: DesktopBridge;
  }
}

export {};
