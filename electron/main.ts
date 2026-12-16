import { startUpdates, checkUpdates } from "./updates.ts";
import { prepareCheckout } from "./checkout.ts";
import { savedKeys, setReviewKey } from "./reviewKeys.ts";
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  shell,
  Tray,
} from "electron";
import type { MenuItemConstructorOptions } from "electron";
import { execFile } from "node:child_process";
import path from "node:path";
import { promisify } from "node:util";
import { getAiCapabilities, runAiReview } from "../server/ai.ts";
import { clearDashboardCache, getDashboard, toApiError } from "../server/dashboard.ts";
import { fetchHistory, clearAuthCache, getAuthStatus, launchGhLogin } from "../server/github.ts";
import { fetchDetails } from "../server/details.ts";
import { submitPullRequestReview } from "../server/githubReview.ts";
import type { DashboardResult, NotifyPayload, NotifyResult } from "../shared/desktop.ts";
import type { AiReviewRequest, SubmitReviewRequest } from "../shared/types.ts";

const execFileAsync = promisify(execFile);

const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const isMac = process.platform === "darwin";
const iconPath = path.join(__dirname, "../build/icon.png");

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

const isExternalHttpUrl = (raw: string) => {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
};

const showWindow = () => {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
};

const sendToRenderer = (channel: string) => {
  showWindow();
  mainWindow?.webContents.send(channel);
};

const buildMenu = () => {
  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? [
          {
            label: "Margin",
            submenu: [
              { role: "about", label: "About Margin" },
              {
                label: "Check for Updates…",
                enabled: app.isPackaged,
                click: () => checkUpdates(true),
              },
              { type: "separator" },
              {
                label: "Settings…",
                accelerator: "CmdOrCtrl+,",
                click: () => sendToRenderer("menu:open-settings"),
              },
              { type: "separator" },
              { role: "services" },
              { type: "separator" },
              { role: "hide", label: "Hide Margin" },
              { role: "hideOthers" },
              { role: "unhide" },
              { type: "separator" },
              { role: "quit", label: "Quit Margin" },
            ] satisfies MenuItemConstructorOptions[],
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Show Local Checkouts",
          click: () => shell.showItemInFolder(path.join(app.getPath("userData"), "Checkouts")),
        },
        {
          label: "Refresh Pull Requests",
          accelerator: "CmdOrCtrl+R",
          click: () => sendToRenderer("menu:refresh"),
        },
        { type: "separator" },
        { role: "resetZoom" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { type: "separator" },
        { role: "togglefullscreen" },
        { type: "separator" },
        { role: "toggleDevTools" },
      ],
    },
    {
      label: "Window",
      submenu: isMac
        ? [
            { role: "minimize" },
            { role: "zoom" },
            { type: "separator" },
            { role: "front" },
            { role: "close" },
          ]
        : [{ role: "minimize" }, { role: "close" }],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

const createWindow = () => {
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 780,
    minHeight: 540,
    title: "Margin",
    icon: iconPath,
    backgroundColor: "#e9eef2",
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: isMac ? { x: 16, y: 12 } : undefined,
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Open GitHub PRs and threads in the default system browser, never inside Electron.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (isExternalHttpUrl(url)) void shell.openExternal(url);
    return { action: "deny" };
  });

  win.webContents.on("will-navigate", (event, url) => {
    const isDevNav = devServerUrl ? url.startsWith(devServerUrl) : false;
    if (!isDevNav && isExternalHttpUrl(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  // On macOS, keep polling and firing desktop alerts when the window is closed.
  win.on("close", (event) => {
    if (isMac && !isQuitting) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on("closed", () => {
    mainWindow = null;
  });

  if (devServerUrl) {
    void win.loadURL(devServerUrl);
  } else {
    void win.loadFile(path.join(__dirname, "../dist/index.html"));
  }

  mainWindow = win;
};

ipcMain.handle("dashboard:fetch", async (_event, force: boolean): Promise<DashboardResult> => {
  try {
    return { ok: true, data: await getDashboard(Boolean(force)) };
  } catch (error) {
    const apiError = toApiError(error);
    console.error(`[dashboard] ${apiError.kind}: ${apiError.message}`);
    return { ok: false, error: apiError };
  }
});

ipcMain.handle("queue:details", (_event, input: unknown) => fetchDetails(input));
ipcMain.handle("checkout:open", async (_event, input: unknown) => {
  const { target, folder, dirty } = await prepareCheckout(
    input,
    path.join(app.getPath("userData"), "Checkouts"),
  );
  if (dirty) {
    const { response } = await dialog.showMessageBox({
      message: "This checkout contains local changes",
      detail: "Files may differ from the pull request. Your edits will be kept.",
      buttons: ["Open anyway", "Cancel"],
      defaultId: 1,
      cancelId: 1,
    });
    if (response !== 0) return false;
  }
  await execFileAsync("/usr/bin/open", ["-a", target, folder]);
  return true;
});
ipcMain.handle("queue:history", (_event, query: string) => fetchHistory(query));
ipcMain.handle("auth:status", () => getAuthStatus());

ipcMain.handle("auth:login", async () => {
  await launchGhLogin();
  clearDashboardCache();
});

ipcMain.handle("auth:reset", () => {
  clearAuthCache();
  clearDashboardCache();
});

ipcMain.handle("ai:capabilities", () => getAiCapabilities(savedKeys));

ipcMain.handle("ai:set-key", (_event, provider, key) => setReviewKey(provider, key));

ipcMain.on("ai:review", async (event, req: AiReviewRequest, id: string) => {
  // An invoke response can overtake the final progress event. Keep both on the same channel.
  const channel = `ai:progress:${id}`;
  const result = await runAiReview(req, savedKeys, (progress) => {
    if (!event.sender.isDestroyed()) event.reply(channel, progress);
  });
  if (!event.sender.isDestroyed()) event.reply(channel, result);
});

ipcMain.handle("review:submit", (_event, req: SubmitReviewRequest) => submitPullRequestReview(req));

ipcMain.handle(
  "dialog:pick-file",
  async (_event, args?: { title?: string; extensions?: string[] }) => {
    const options: Electron.OpenDialogOptions = {
      title: args?.title ?? "Choose file",
      properties: ["openFile"],
      filters: args?.extensions?.length
        ? [{ name: "Markdown", extensions: args.extensions }]
        : undefined,
    };
    const result = mainWindow
      ? await dialog.showOpenDialog(mainWindow, options)
      : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  },
);

ipcMain.handle("dialog:pick-dir", async (_event, args?: { title?: string }) => {
  const options: Electron.OpenDialogOptions = {
    title: args?.title ?? "Choose folder",
    properties: ["openDirectory"],
  };
  const result = mainWindow
    ? await dialog.showOpenDialog(mainWindow, options)
    : await dialog.showOpenDialog(options);
  return result.canceled ? null : (result.filePaths[0] ?? null);
});

const sendOsascriptNotification = async (payload: NotifyPayload): Promise<NotifyResult> => {
  try {
    await execFileAsync("osascript", [
      "-e",
      "on run argv",
      "-e",
      "display notification (item 2 of argv) with title (item 1 of argv)",
      "-e",
      "end run",
      "--",
      payload.title,
      payload.body,
    ]);
    return { ok: true };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

ipcMain.handle("notify:show", async (_event, payload: NotifyPayload): Promise<NotifyResult> => {
  if (!Notification.isSupported()) {
    return isMac
      ? sendOsascriptNotification(payload)
      : { ok: false, error: "Notifications are not supported on this system." };
  }
  return new Promise<NotifyResult>((resolve) => {
    let settled = false;
    const finish = (result: NotifyResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const notification = new Notification({ title: payload.title, body: payload.body });
    notification.on("show", () => finish({ ok: true }));
    notification.on("failed", (_e, err) => {
      console.error(`[notify] Electron notification failed: ${err}`);
      if (isMac) {
        void sendOsascriptNotification(payload).then(finish);
      } else {
        finish({ ok: false, error: err || "Notification failed." });
      }
    });
    notification.on("click", () => {
      if (payload.url && isExternalHttpUrl(payload.url)) {
        void shell.openExternal(payload.url);
      } else {
        showWindow();
      }
    });
    notification.show();
    // macOS doesn't always emit "show" synchronously when Focus/DND is active.
    setTimeout(() => finish({ ok: true }), 1200);
  });
});

ipcMain.handle("notify:open-settings", async () => {
  if (isMac) {
    await shell.openExternal(
      "x-apple.systempreferences:com.apple.Notifications-Settings.extension",
    );
  }
});

ipcMain.on("badge:set", (_event, count: number) => {
  const safeCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 0;
  if (isMac && app.dock) {
    app.dock.setBadge(safeCount > 0 ? String(safeCount) : "");
  } else {
    app.setBadgeCount(safeCount);
  }
});

let tray: Tray | undefined;
function updateTray(items: { title: string; url: string }[], count: number) {
  if (!tray) return;
  tray.setTitle(count ? String(count) : "");
  tray.setToolTip(`Margin · ${count} waiting for you`);
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Margin", click: showWindow },
      { type: "separator" },
      { label: count ? `${count} waiting on you` : "No reviews waiting", enabled: false },
      ...items
        .slice(0, 8)
        .filter((i) => i.url.startsWith("https://github.com/"))
        .map((i) => ({
          label: i.title.replace(/[\r\n]/g, " ").slice(0, 90),
          click: () => {
            void shell.openExternal(i.url);
          },
        })),
      { type: "separator" },
      { label: "Refresh", click: () => mainWindow?.webContents.send("menu:refresh") },
      { label: "Settings…", click: () => sendToRenderer("menu:open-settings") },
      { role: "quit" },
    ]),
  );
}
ipcMain.on("tray:update", (_event, items, count) => updateTray(items, count));
app.setName("Margin");

app.on("before-quit", () => {
  isQuitting = true;
});

app.on("activate", () => {
  if (mainWindow) {
    showWindow();
  } else {
    createWindow();
  }
});

app.on("window-all-closed", () => {
  if (!isMac) app.quit();
});

void app.whenReady().then(() => {
  if (isMac && app.dock) {
    const icon = nativeImage.createFromPath(iconPath);
    if (!icon.isEmpty()) {
      app.dock.setIcon(icon);
      tray = new Tray(icon.resize({ width: 18, height: 18 }));
      updateTray([], 0);
    }
  }
  if (isMac && app.isPackaged)
    startUpdates(() => {
      isQuitting = true;
    });
  buildMenu();
  createWindow();
});
