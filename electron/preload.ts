import { contextBridge, ipcRenderer } from "electron";
import type { ReviewProgress } from "../shared/reviewProgress.ts";
import type {
  DashboardResult,
  DesktopBridge,
  NotifyPayload,
  NotifyResult,
} from "../shared/desktop.ts";
import type {
  AiCapabilities,
  AiReviewResult,
  AuthStatus,
  SubmitReviewRequest,
  SubmitReviewResult,
} from "../shared/types.ts";

const subscribe = (channel: string, handler: () => void) => {
  const listener = () => handler();
  ipcRenderer.on(channel, listener);
  return () => {
    ipcRenderer.removeListener(channel, listener);
  };
};

const bridge: DesktopBridge = {
  isDesktop: true,
  platform: process.platform,
  fetchDashboard: (force) =>
    ipcRenderer.invoke("dashboard:fetch", force) as Promise<DashboardResult>,
  details: (input) => ipcRenderer.invoke("queue:details", input),
  history: (query) => ipcRenderer.invoke("queue:history", query),
  getAuthStatus: () => ipcRenderer.invoke("auth:status") as Promise<AuthStatus>,
  launchGhLogin: () => ipcRenderer.invoke("auth:login") as Promise<void>,
  resetAuthCache: () => ipcRenderer.invoke("auth:reset") as Promise<void>,
  getAiCapabilities: () => ipcRenderer.invoke("ai:capabilities") as Promise<AiCapabilities>,
  setReviewKey: (provider, key) => ipcRenderer.invoke("ai:set-key", provider, key),
  runAiReview: (req, onProgress) =>
    new Promise<AiReviewResult>((resolve, reject) => {
      const id = crypto.randomUUID();
      const channel = `ai:progress:${id}`;
      const listener = (
        _event: Electron.IpcRendererEvent,
        message: ReviewProgress | AiReviewResult,
      ) => {
        if ("ok" in message) {
          ipcRenderer.removeListener(channel, listener);
          resolve(message);
        } else {
          onProgress(message);
        }
      };
      ipcRenderer.on(channel, listener);
      try {
        ipcRenderer.send("ai:review", req, id);
      } catch (error) {
        ipcRenderer.removeListener(channel, listener);
        reject(error);
      }
    }),
  submitReview: (req: SubmitReviewRequest) =>
    ipcRenderer.invoke("review:submit", req) as Promise<SubmitReviewResult>,
  pickFile: (args) => ipcRenderer.invoke("dialog:pick-file", args) as Promise<string | null>,
  pickDirectory: (args) => ipcRenderer.invoke("dialog:pick-dir", args) as Promise<string | null>,
  notify: (payload: NotifyPayload) =>
    ipcRenderer.invoke("notify:show", payload) as Promise<NotifyResult>,
  openNotificationSettings: () => ipcRenderer.invoke("notify:open-settings") as Promise<void>,
  openCheckout: (input) => ipcRenderer.invoke("checkout:open", input),
  setTray: (items, count) => ipcRenderer.send("tray:update", items, count),
  setBadge: (count) => ipcRenderer.send("badge:set", count),
  onOpenSettings: (handler) => subscribe("menu:open-settings", handler),
  onRefresh: (handler) => subscribe("menu:refresh", handler),
};

contextBridge.exposeInMainWorld("prMonitor", bridge);
