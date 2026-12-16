import { execFile, spawn } from "node:child_process";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline";
import { promisify } from "node:util";
import { z } from "zod";
import type {
  AiCapabilities,
  AiProviderInfo,
  AiReviewComment,
  AiReviewOutput,
  AiReviewRequest,
  AiReviewResult,
  DiscoveredSkill,
} from "../shared/types.ts";
import { isDirectProvider, providerOptions, providerIds } from "../shared/providers.ts";
import { getReviewKey, keySource, runDirectReview, type SavedKeys } from "./directReview.ts";
import type { OnReviewProgress } from "../shared/reviewProgress.ts";
import { reportCliActivity, type CliProgress } from "./cliProgress.ts";
import { resolveCommentLocation } from "./diff.ts";
import { envWithCliPaths } from "./github.ts";
import { fetchPrForReview, type FetchedPrForReview } from "./githubReview.ts";

const execFileAsync = promisify(execFile);

const reviewTimeoutMs = 300_000;
const maxSkillChars = 20_000;

const reviewOutputSchema = z.object({
  summary: z.string(),
  recommendedVerdict: z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]),
  comments: z.array(
    z.object({
      path: z.string(),
      line: z.number().int().nonnegative(),
      side: z.enum(["RIGHT", "LEFT"]),
      severity: z.enum(["critical", "warning", "suggestion", "nit"]),
      title: z.string(),
      body: z.string(),
    }),
  ),
});

const reviewJsonSchema = {
  type: "object",
  additionalProperties: false,
  required: ["summary", "recommendedVerdict", "comments"],
  properties: {
    summary: {
      type: "string",
      description: "Concise 2-4 sentence overall assessment of the pull request.",
    },
    recommendedVerdict: { type: "string", enum: ["APPROVE", "REQUEST_CHANGES", "COMMENT"] },
    comments: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["path", "line", "side", "severity", "title", "body"],
        properties: {
          path: { type: "string", description: "Repo-relative file path from the PR diff." },
          line: {
            type: "integer",
            description:
              "1-based line number from the R<n> or L<n> prefix in the diff, or 0 for a file-level note.",
          },
          side: { type: "string", enum: ["RIGHT", "LEFT"] },
          severity: { type: "string", enum: ["critical", "warning", "suggestion", "nit"] },
          title: { type: "string", description: "Short 3-8 word summary of the issue." },
          body: {
            type: "string",
            description: "Actionable explanation and suggested fix in Markdown.",
          },
        },
      },
    },
  },
};

const claudeEnvelopeSchema = z.object({
  is_error: z.boolean().optional(),
  result: z.string().optional(),
  structured_output: z.unknown().optional(),
});

const remoteRepoPattern = /(?:github\.com[:/])([^/\s]+\/[^/\s]+?)(?:\.git)?$/i;

export const parseGitHubRepoFromRemote = (remoteUrl: string): string | null => {
  const match = remoteRepoPattern.exec(remoteUrl.trim());
  return match?.[1] ?? null;
};

const gitUrlLinePattern = /^\s*url\s*=\s*(.+)$/gm;

const repoMatchesGitConfig = (configText: string, targetRepo: string) => {
  const target = targetRepo.toLowerCase();
  for (const match of configText.matchAll(gitUrlLinePattern)) {
    const parsed = parseGitHubRepoFromRemote(match[1] ?? "");
    if (parsed && parsed.toLowerCase() === target) return true;
  }
  return false;
};

const skippedDirs = new Set([
  "node_modules",
  ".git",
  "dist",
  "dist-electron",
  "release",
  "build",
  "target",
]);

// Walks reposRoot up to depth 2 so layouts like ~/Projects/repo and ~/Projects/org/repo both work.
export const findLocalRepo = async (
  reposRoot: string,
  targetRepo: string,
): Promise<string | null> => {
  const root = reposRoot.trim();
  if (!root) return null;

  const scanDir = async (dir: string, depth: number): Promise<string | null> => {
    try {
      const config = await fs.readFile(path.join(dir, ".git", "config"), "utf8");
      if (repoMatchesGitConfig(config, targetRepo)) return dir;
    } catch {
      // Not a git checkout (or worktree without direct config); keep scanning children.
    }

    if (depth >= 2) return null;
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name.startsWith(".") || skippedDirs.has(entry.name)) continue;
        const found = await scanDir(path.join(dir, entry.name), depth + 1);
        if (found) return found;
      }
    } catch {
      return null;
    }
    return null;
  };

  return scanDir(root, 0);
};

const frontmatterPattern = /^---\r?\n([\s\S]*?)\r?\n---/;

export const parseSkillFrontmatter = (
  markdown: string,
): { name?: string; description?: string } => {
  const match = frontmatterPattern.exec(markdown);
  if (!match?.[1]) return {};
  const fields: { name?: string; description?: string } = {};
  for (const line of match[1].split(/\r?\n/)) {
    const idx = line.indexOf(":");
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim();
    const rawValue = line.slice(idx + 1).trim();
    const value = rawValue.replace(/^(['"])(.*)\1$/, "$2").trim();
    if (key === "name" && value) fields.name = value;
    if (key === "description" && value) fields.description = value;
  }
  return fields;
};

const skillSearchRoots = (): { dir: string; source: DiscoveredSkill["source"] }[] => {
  const home = os.homedir();
  return [
    { dir: path.join(home, ".agents", "skills"), source: "agents" },
    { dir: path.join(home, ".codex", "skills"), source: "codex" },
    { dir: path.join(home, ".claude", "skills"), source: "claude" },
  ];
};

const pluginManifestSchema = z.object({
  name: z.string().optional(),
  displayName: z.string().optional(),
  extensions: z
    .object({
      "com.openai": z
        .object({
          interface: z
            .object({
              displayName: z.string().optional(),
            })
            .optional(),
        })
        .optional(),
    })
    .optional(),
});

const readPluginDisplayName = async (versionDir: string, fallbackName: string): Promise<string> => {
  const candidates = [
    path.join(versionDir, "plugin.json"),
    path.join(versionDir, ".codex-plugin", "plugin.json"),
    path.join(versionDir, ".claude-plugin", "plugin.json"),
  ];
  for (const manifestPath of candidates) {
    try {
      const raw = await fs.readFile(manifestPath, "utf8");
      const parsed = pluginManifestSchema.safeParse(JSON.parse(raw));
      if (!parsed.success) continue;
      const openaiName = parsed.data.extensions?.["com.openai"]?.interface?.displayName?.trim();
      if (openaiName) return openaiName;
      if (parsed.data.displayName?.trim()) return parsed.data.displayName.trim();
      if (parsed.data.name?.trim()) return parsed.data.name.trim();
    } catch {
      // Check next manifest candidate
    }
  }
  return fallbackName;
};

const pickLatestVersionDir = async (pluginDir: string): Promise<string | null> => {
  let entries;
  try {
    entries = await fs.readdir(pluginDir, { withFileTypes: true });
  } catch {
    return null;
  }
  const versions = entries
    .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith("."))
    .map((e) => e.name);
  if (!versions.length) return null;
  if (versions.includes("latest")) return path.join(pluginDir, "latest");
  versions.sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  const latest = versions[0];
  return latest ? path.join(pluginDir, latest) : null;
};

export const discoverPluginCacheSkills = async (
  cacheRoot: string,
  source: "codex-plugin" | "claude-plugin",
): Promise<DiscoveredSkill[]> => {
  const seen = new Set<string>();
  const skills: DiscoveredSkill[] = [];

  let marketplaces;
  try {
    marketplaces = await fs.readdir(cacheRoot, { withFileTypes: true });
  } catch {
    return skills;
  }

  const readSkillFile = async (args: {
    skillPath: string;
    fallbackSkillName: string;
    pluginName: string;
    isUserPlugin: boolean;
  }) => {
    try {
      const real = await fs.realpath(args.skillPath);
      if (seen.has(real)) return;
      seen.add(real);
      const content = await fs.readFile(real, "utf8");
      const meta = parseSkillFrontmatter(content);
      skills.push({
        name: meta.name ?? args.fallbackSkillName,
        description: meta.description ?? "",
        path: real,
        source,
        pluginName: args.pluginName,
        isUserPlugin: args.isUserPlugin,
      });
    } catch {
      // No readable SKILL.md
    }
  };

  for (const marketplace of marketplaces) {
    if (
      (!marketplace.isDirectory() && !marketplace.isSymbolicLink()) ||
      marketplace.name.startsWith(".")
    )
      continue;
    const isUserPlugin =
      marketplace.name === "created-by-me-remote" || marketplace.name === "local";
    const marketplaceDir = path.join(cacheRoot, marketplace.name);

    let plugins;
    try {
      plugins = await fs.readdir(marketplaceDir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const plugin of plugins) {
      if ((!plugin.isDirectory() && !plugin.isSymbolicLink()) || plugin.name.startsWith("."))
        continue;
      const versionDir = await pickLatestVersionDir(path.join(marketplaceDir, plugin.name));
      if (!versionDir) continue;

      const pluginName = await readPluginDisplayName(versionDir, plugin.name);
      const skillsDir = path.join(versionDir, "skills");

      let skillDirs;
      try {
        skillDirs = await fs.readdir(skillsDir, { withFileTypes: true });
      } catch {
        // Fallback for single-skill plugins that put SKILL.md directly at version root.
        await readSkillFile({
          skillPath: path.join(versionDir, "SKILL.md"),
          fallbackSkillName: plugin.name,
          pluginName,
          isUserPlugin,
        });
        continue;
      }

      for (const skillDir of skillDirs) {
        if (
          (!skillDir.isDirectory() && !skillDir.isSymbolicLink()) ||
          skillDir.name.startsWith(".")
        )
          continue;
        await readSkillFile({
          skillPath: path.join(skillsDir, skillDir.name, "SKILL.md"),
          fallbackSkillName: skillDir.name,
          pluginName,
          isUserPlugin,
        });
      }
    }
  }

  return skills;
};

const isReviewSkill = (skill: DiscoveredSkill) =>
  /review|pr\b|code-simplifier/i.test(
    `${skill.pluginName ?? ""} ${skill.name} ${skill.description}`,
  );

const skillTier = (skill: DiscoveredSkill) => {
  if (skill.isUserPlugin && isReviewSkill(skill)) return 3;
  if (isReviewSkill(skill)) return 2;
  if (skill.isUserPlugin) return 1;
  return 0;
};

export const discoverSkills = async (): Promise<DiscoveredSkill[]> => {
  const seenPaths = new Set<string>();
  const seenKeys = new Set<string>();
  const skills: DiscoveredSkill[] = [];

  const pushUnique = (skill: DiscoveredSkill) => {
    const key = `${(skill.pluginName ?? "").toLowerCase()}::${skill.name.toLowerCase()}`;
    if (seenPaths.has(skill.path) || seenKeys.has(key)) return;
    seenPaths.add(skill.path);
    seenKeys.add(key);
    skills.push(skill);
  };

  for (const root of skillSearchRoots()) {
    let entries;
    try {
      entries = await fs.readdir(root.dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      if ((!entry.isDirectory() && !entry.isSymbolicLink()) || entry.name.startsWith(".")) continue;
      const skillPath = path.join(root.dir, entry.name, "SKILL.md");
      try {
        const real = await fs.realpath(skillPath);
        if (seenPaths.has(real)) continue;
        const content = await fs.readFile(real, "utf8");
        const meta = parseSkillFrontmatter(content);
        pushUnique({
          name: meta.name ?? entry.name,
          description: meta.description ?? "",
          path: real,
          source: root.source,
        });
      } catch {
        // Folder has no readable SKILL.md
      }
    }
  }

  const home = os.homedir();
  const [codexPluginSkills, claudePluginSkills] = await Promise.all([
    discoverPluginCacheSkills(path.join(home, ".codex", "plugins", "cache"), "codex-plugin"),
    discoverPluginCacheSkills(path.join(home, ".claude", "plugins", "cache"), "claude-plugin"),
  ]);

  for (const skill of [...codexPluginSkills, ...claudePluginSkills]) {
    pushUnique(skill);
  }

  return skills.sort((a, b) => {
    const tierDiff = skillTier(b) - skillTier(a);
    if (tierDiff !== 0) return tierDiff;
    const pluginDiff = (a.pluginName ?? a.name).localeCompare(b.pluginName ?? b.name);
    return pluginDiff !== 0 ? pluginDiff : a.name.localeCompare(b.name);
  });
};

const reviewCliEnv = (cmd: string) => {
  const env: NodeJS.ProcessEnv = envWithCliPaths();
  for (const name of Object.keys(env)) {
    if (/^(GH_|GITHUB_)/i.test(name)) delete env[name];
  }
  delete env[cmd === "codex" ? "ANTHROPIC_API_KEY" : "OPENAI_API_KEY"];
  return env;
};

const probeCli = async (cmd: string, args: string[]): Promise<string | null> => {
  try {
    const { stdout, stderr } = await execFileAsync(cmd, args, {
      env: reviewCliEnv(cmd),
      timeout: 5_000,
    });
    return (stdout || stderr).trim().split(/\r?\n/)[0] ?? null;
  } catch {
    return null;
  }
};

const probeCodexLoggedIn = async (): Promise<boolean> => {
  try {
    const { stdout, stderr } = await execFileAsync("codex", ["login", "status"], {
      env: reviewCliEnv("codex"),
      timeout: 5_000,
    });
    return /logged in/i.test(`${stdout}\n${stderr}`);
  } catch {
    return false;
  }
};

export const getAiCapabilities = async (saved?: SavedKeys): Promise<AiCapabilities> => {
  const [claudeVersion, codexVersion, skills] = await Promise.all([
    probeCli("claude", ["--version"]),
    probeCli("codex", ["--version"]),
    discoverSkills(),
  ]);
  const codexLoggedIn = codexVersion ? await probeCodexLoggedIn() : false;

  const providers = providerOptions.map((provider): AiProviderInfo => {
    if (isDirectProvider(provider.id)) {
      const source = keySource(provider.id, saved);
      return { ...provider, keySource: source, loggedIn: Boolean(source) };
    }
    const version = provider.id === "codex" ? codexVersion : claudeVersion;
    const loggedIn = provider.id === "codex" ? codexLoggedIn : version ? null : false;
    return { ...provider, available: Boolean(version), loggedIn, version };
  });

  return {
    providers,
    skills,
    defaultReposRoot: path.join(os.homedir(), "Projects"),
  };
};

export const extractLastJsonObject = (text: string): unknown => {
  const trimmed = text.trim();
  if (!trimmed) throw new Error("CLI produced empty output.");
  try {
    return JSON.parse(trimmed);
  } catch {
    // Claude Code can emit warning lines before the final JSON envelope.
  }

  const lines = trimmed.split(/\r?\n/).reverse();
  for (const line of lines) {
    const candidate = line.trim();
    if (!candidate.startsWith("{")) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // keep scanning
    }
  }
  throw new Error("Could not find a JSON object in CLI output.");
};

const unsupportedModel = /model is not supported when using Codex with a ChatGPT account/i;

const spawnWithStdin = (
  args: CliProgress & {
    cmd: string;
    cliArgs: string[];
    cwd: string;
    stdin: string;
  },
): Promise<{ code: number | null; result: unknown; stderr: string; modelRejected: boolean }> =>
  new Promise((resolve, reject) => {
    const child = spawn(args.cmd, args.cliArgs, {
      cwd: args.cwd,
      env: reviewCliEnv(args.cmd),
      stdio: ["pipe", "pipe", "pipe"],
    });

    let result: unknown;
    let modelRejected = false;
    let stderr = "";
    let timedOut = false;

    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
    }, reviewTimeoutMs);

    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on("line", (line) => {
      let event;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (args.cmd === "claude" && event?.type === "result") result = event;
      if (
        (event?.type === "error" || event?.type === "turn.failed") &&
        unsupportedModel.test(line)
      ) {
        modelRejected = true;
      }
      reportCliActivity(event, args);
    });
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr += chunk;
    });

    child.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (timedOut) {
        reject(new Error(`AI review timed out after ${reviewTimeoutMs / 1000}s.`));
        return;
      }
      resolve({
        code,
        result,
        stderr,
        modelRejected: modelRejected || unsupportedModel.test(stderr),
      });
    });

    // A CLI can reject a model or flag before it consumes the diff.
    child.stdin.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code !== "EPIPE") reject(err);
    });
    child.stdin.end(args.stdin);
  });

const buildPrompt = (args: {
  pr: FetchedPrForReview;
  localRepoPath: string | null;
  skillText: string | null;
  skillName: string | null;
  skillDir: string | null;
}) => {
  const { pr, localRepoPath, skillText, skillName, skillDir } = args;

  const contextSection = localRepoPath
    ? [
        `Local checkout available at \`${localRepoPath}\` (read-only).`,
        "You may inspect surrounding files in the working directory for callers, types, or tests, but do NOT modify files, do NOT run test suites/builds/linters, and do NOT assume the checked-out branch matches the PR head — the annotated diff below is the authoritative record of what this PR changes.",
      ].join(" ")
    : "No local clone was matched; base your review strictly on the PR description and annotated diff below.";

  const skillSection = skillText
    ? [
        `Follow the review skill "${skillName ?? "Custom"}" below${skillDir ? ` (skill directory: \`${skillDir}\`, where any sibling \`references/\` files live)` : ""}:`,
        "",
        `<review_skill>\n${skillText.slice(0, maxSkillChars)}\n</review_skill>`,
      ].join("\n")
    : [
        "Use your standard thorough code review judgment:",
        "- Focus on real bugs, logic errors, edge cases, security/auth issues, data-loss risks, regressions, and missing critical tests.",
        "- Skip trivial formatting or style nitpicks unless they create real ambiguity.",
        "- Only cite files and line numbers present in the PR diff.",
      ].join("\n");

  return [
    `Review GitHub Pull Request ${pr.repo}#${pr.number}: "${pr.title}"`,
    `Branches: ${pr.baseRef} <- ${pr.headRef} (+${pr.additions}/-${pr.deletions} across ${pr.changedFiles} files)`,
    "",
    contextSection,
    "",
    skillSection,
    "",
    "Line numbering guide for the annotated diff below:",
    "- Lines prefixed `R<n> +...` or `R<n>  ...` belong to side `RIGHT` at 1-based line `<n>`.",
    "- Lines prefixed `L<n> -...` belong to side `LEFT` at 1-based line `<n>`.",
    '- If a comment applies generally to a file rather than a diff line, use `line: 0` and `side: "RIGHT"`.',
    "- Return only valid JSON matching the requested schema. If the PR looks clean, return an empty `comments` array and recommend `APPROVE`.",
    "",
    pr.description.trim()
      ? `<pr_description>\n${pr.description.slice(0, 4000)}\n</pr_description>\n`
      : "",
    `<annotated_diff>\n${pr.annotatedDiff}\n</annotated_diff>`,
  ]
    .filter(Boolean)
    .join("\n");
};

const runWithClaude = async (
  args: CliProgress & {
    prompt: string;
    model: string;
    skillDir: string | null;
  },
) => {
  const cliArgs = [
    "-p",
    "--output-format",
    "stream-json",
    "--verbose",
    "--json-schema",
    JSON.stringify(reviewJsonSchema),
  ];
  if (args.model.trim()) cliArgs.push("--model", args.model.trim());
  if (args.localRepoPath || args.skillDir) {
    cliArgs.push("--allowedTools", "Read,Grep,Glob");
    if (args.skillDir) cliArgs.push("--add-dir", args.skillDir);
  } else {
    cliArgs.push("--tools", "");
  }

  const res = await spawnWithStdin({
    ...args,
    cmd: "claude",
    cliArgs,
    cwd: args.localRepoPath ?? os.tmpdir(),
    stdin: args.prompt,
  });

  if (!res.result) {
    if (res.code !== 0) throw new Error(res.stderr.trim() || `claude exited with code ${res.code}`);
    throw new Error("Claude Code closed before returning a review.");
  }

  const envelope = claudeEnvelopeSchema.parse(res.result);
  if (envelope.is_error) {
    throw new Error(envelope.result || "Claude Code returned an error.");
  }

  const rawStructured =
    envelope.structured_output ?? (envelope.result ? extractLastJsonObject(envelope.result) : null);
  if (!rawStructured) {
    throw new Error("Claude Code did not return structured review output.");
  }
  return reviewOutputSchema.parse(rawStructured);
};

const runWithCodex = async (
  args: CliProgress & {
    prompt: string;
    model: string;
  },
) => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "margin-codex-"));
  const schemaPath = path.join(tmpDir, "schema.json");
  const outPath = path.join(tmpDir, "out.json");

  try {
    await fs.writeFile(schemaPath, JSON.stringify(reviewJsonSchema), "utf8");

    const cliArgs = [
      "exec",
      "--json",
      "--sandbox",
      "read-only",
      "--output-schema",
      schemaPath,
      "-o",
      outPath,
      "--skip-git-repo-check",
    ];
    if (args.model.trim()) cliArgs.push("-m", args.model.trim());
    if (args.localRepoPath) cliArgs.push("-C", args.localRepoPath);
    cliArgs.push("-");

    const execute = (commandArgs: string[]) =>
      spawnWithStdin({
        ...args,
        cmd: "codex",
        cliArgs: commandArgs,
        cwd: args.localRepoPath ?? os.tmpdir(),
        stdin: args.prompt,
      });

    let res = await execute(cliArgs);
    if (res.code !== 0 && res.modelRejected && !args.model.trim()) {
      // Keep the CLI login but retry without an incompatible model inherited from config.toml.
      args.onProgress?.({ stage: "retrying" });
      res = await execute(["exec", "--ignore-user-config", ...cliArgs.slice(1)]);
    }
    if (res.code !== 0) {
      if (res.modelRejected || res.stderr.includes("unexpected argument '--ignore-user-config'")) {
        throw new Error(
          "Codex cannot use this model with your ChatGPT login. Choose a supported model in Settings → AI review or select OpenAI API with an API key.",
        );
      }
      const errTail = res.stderr.trim().split(/\r?\n/).slice(-8).join("\n");
      throw new Error(errTail || `codex exited with code ${res.code}`);
    }

    const rawOut = await fs.readFile(outPath, "utf8");
    return reviewOutputSchema.parse(JSON.parse(rawOut));
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true });
  }
};

export const runAiReview = async (
  req: AiReviewRequest,
  saved?: SavedKeys,
  onProgress?: OnReviewProgress,
): Promise<AiReviewResult> => {
  const startedAt = Date.now();
  try {
    if (!providerIds.includes(req.provider)) throw new Error("Unknown review provider.");
    const direct = isDirectProvider(req.provider)
      ? { provider: req.provider, key: await getReviewKey(req.provider, saved) }
      : null;
    onProgress?.({ stage: "fetching" });
    const [pr, localRepoPath, skillText] = await Promise.all([
      fetchPrForReview({ repo: req.repo, number: req.number, since: req.since }),
      direct ? null : findLocalRepo(req.reposRoot, req.repo),
      req.skill.kind === "file" ? fs.readFile(req.skill.path, "utf8") : Promise.resolve(null),
    ]);

    const skillName = req.skill.kind === "file" ? req.skill.name : null;
    const skillDir = !direct && req.skill.kind === "file" ? path.dirname(req.skill.path) : null;
    const prompt = buildPrompt({ pr, localRepoPath, skillText, skillName, skillDir });

    onProgress?.({
      stage: "context",
      changedFiles: pr.changedFiles,
      additions: pr.additions,
      deletions: pr.deletions,
      local: Boolean(localRepoPath),
    });
    const cli = { prompt, model: req.model, localRepoPath, files: pr.patchesByPath, onProgress };
    const parsed = direct
      ? reviewOutputSchema.parse(
          await runDirectReview({
            ...direct,
            onProgress,
            prompt,
            model: req.model,
            schema: reviewJsonSchema,
            timeoutMs: reviewTimeoutMs,
          }),
        )
      : req.provider === "claude"
        ? await runWithClaude({ ...cli, skillDir })
        : await runWithCodex(cli);

    onProgress?.({ stage: "checking" });
    const comments: AiReviewComment[] = parsed.comments.map((c, idx) => {
      const patch = pr.patchesByPath.get(c.path);
      const lines = pr.included.get(c.path)?.annotated.split("\n") ?? [];
      const resolved = resolveCommentLocation({
        patch,
        line: c.line > 0 ? c.line : null,
        side: c.side,
      });
      const location = req.since ? c : resolved;
      const at = lines.findIndex((l) =>
        l.startsWith((location.side === "RIGHT" ? "R" : "L") + location.line + " "),
      );
      return {
        id: `c-${idx}`,
        snippet:
          at < 0
            ? undefined
            : lines
                .slice(Math.max(at - 3, 0), at + 4)
                .join("\n")
                .slice(0, 1800),
        path: c.path,
        line: location.line || null,
        side: location.side,
        severity: c.severity,
        title: c.title,
        body: c.body,
        diffValid: req.since
          ? c.side === "RIGHT" &&
            resolved.side === "RIGHT" &&
            resolved.line === c.line &&
            resolved.diffValid
          : resolved.diffValid,
      };
    });

    const review: AiReviewOutput = {
      summary: parsed.summary,
      recommendedVerdict: parsed.recommendedVerdict,
      comments,
      provider: req.provider,
      skillLabel: skillName ?? "Built-in",
      localRepoPath,
      commitId: pr.commitId,
      since: req.since,
      coverage: { included: [...pr.included.keys()], omitted: pr.omitted, unloaded: pr.unloaded },
      durationMs: Date.now() - startedAt,
    };

    return { ok: true, review };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};
