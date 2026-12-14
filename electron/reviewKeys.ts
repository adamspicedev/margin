import { app, safeStorage } from "electron";
import { existsSync } from "node:fs";
import { readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { isDirectProvider, type DirectProvider } from "../shared/providers.ts";
import type { SavedKeys } from "../server/directReview.ts";

const keyFile = (provider: DirectProvider) =>
  path.join(app.getPath("userData"), `review-${provider}.enc`);

const requireEncryption = async () => {
  if (
    !(await safeStorage.isAsyncEncryptionAvailable()) ||
    (process.platform === "linux" && safeStorage.getSelectedStorageBackend() === "basic_text")
  ) {
    throw new Error("Secure storage is unavailable.");
  }
};

export const savedKeys: SavedKeys = {
  has: (provider) => existsSync(keyFile(provider)),
  async read(provider) {
    try {
      await requireEncryption();
      const encrypted = await readFile(keyFile(provider));
      return (await safeStorage.decryptStringAsync(encrypted)).result;
    } catch {
      throw new Error("Could not unlock the saved API key. Save it again in Settings → AI review.");
    }
  },
};

export const setReviewKey = async (provider: DirectProvider, key: string | null) => {
  if (!isDirectProvider(provider)) throw new Error("Unknown API provider.");
  const file = keyFile(provider);
  if (key === null) return rm(file, { force: true });
  if (typeof key !== "string" || !/^[!-~]+$/.test(key.trim())) throw new Error("Invalid API key.");
  await requireEncryption();
  const encrypted = await safeStorage.encryptStringAsync(key.trim());
  const temp = file + ".tmp";
  await writeFile(temp, encrypted, { mode: 0o600 });
  await rename(temp, file);
};
