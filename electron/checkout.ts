import { z } from "zod";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdir, mkdtemp, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { envWithCliPaths } from "../server/github.ts";
const request = z.object({
  repo: z
    .string()
    .regex(/^[a-z0-9-]+\/[\w.-]+$/i)
    .refine((r) => !/^\.+$/.test(r.split("/")[1] ?? "")),
  head: z.string().regex(/^[a-f0-9]{40}$/),
  number: z.number().int().positive(),
  target: z.enum(["Visual Studio Code", "Cursor", "Terminal"]),
});
const run = promisify(execFile);
export async function prepareCheckout(input: unknown, root: string) {
  const { repo, number, head, target } = request.parse(input);
  const folder = path.join(root, repo, String(number), head);
  const parent = path.dirname(folder);
  const git = async (cwd: string, ...args: string[]) =>
    run("/usr/bin/git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      env: { ...envWithCliPaths(), GIT_TERMINAL_PROMPT: "0" },
      timeout: 120000,
    });
  await mkdir(parent, { recursive: true, mode: 0o700 });
  if (!(await stat(folder).catch(() => null))) {
    const tmp = await mkdtemp(path.join(parent, "download-"));
    try {
      await git(tmp, "init", "--quiet");
      await git(tmp, "remote", "add", "origin", `https://github.com/${repo}.git`);
      await git(
        tmp,
        "-c",
        "credential.helper=",
        "-c",
        "credential.helper=!gh auth git-credential",
        "fetch",
        "--depth=1",
        "--no-tags",
        "origin",
        `refs/pull/${number}/head`,
      );
      if ((await git(tmp, "rev-parse", "FETCH_HEAD")).stdout.trim() !== head)
        throw new Error("PR changed. Refresh first.");
      await git(tmp, "checkout", "--detach", head);
      await rename(tmp, folder);
    } finally {
      await rm(tmp, { recursive: true, force: true });
    }
  }
  if ((await git(folder, "rev-parse", "HEAD")).stdout.trim() !== head)
    throw new Error("Checkout has changed.");
  const dirty = Boolean((await git(folder, "status", "--porcelain")).stdout.trim());
  return { folder, target, dirty };
}
