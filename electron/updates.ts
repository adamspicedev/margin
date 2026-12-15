import { app, autoUpdater, dialog } from "electron";
let manual = false;
let checking = false;
let ready = false;
let prompting = false;
function finish(message: string) {
  checking = false;
  if (manual) void dialog.showMessageBox({ message });
  manual = false;
}
async function restart() {
  if (prompting) return;
  prompting = true;
  const { response } = await dialog.showMessageBox({
    message: "A Margin update is ready",
    detail: "Finish any running reviews before restarting.",
    buttons: ["Restart and install", "Later"],
    defaultId: 1,
    cancelId: 1,
  });
  prompting = false;
  if (response === 0) autoUpdater.quitAndInstall();
}
export function checkUpdates(interactive = false) {
  if (ready) {
    if (interactive) void restart();
    return;
  }
  manual ||= interactive;
  if (checking) return;
  checking = true;
  try {
    autoUpdater.checkForUpdates();
  } catch {
    finish("Could not check for updates. Try again later.");
  }
}
export function startUpdates(onQuit: () => void) {
  autoUpdater.on("before-quit-for-update", () => {
    onQuit();
  });
  autoUpdater.on("error", () =>
    finish("Could not download an update. Check your connection and installation location."),
  );
  autoUpdater.on("update-not-available", () => finish("Margin is up to date."));
  autoUpdater.on("update-downloaded", () => {
    ready = true;
    checking = false;
    manual = false;
    void restart();
  });
  autoUpdater.setFeedURL({
    url: `https://update.electronjs.org/adamspicedev/margin/darwin-${process.arch}/${app.getVersion()}`,
  });
  checkUpdates();
  setInterval(() => checkUpdates(), 4 * 60 * 60 * 1000).unref();
}
