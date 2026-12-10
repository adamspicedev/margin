import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  discoverPluginCacheSkills,
  extractLastJsonObject,
  findLocalRepo,
  parseGitHubRepoFromRemote,
  parseSkillFrontmatter,
} from "./ai.ts";

describe("parseGitHubRepoFromRemote", () => {
  it("extracts owner/repo from https, ssh, and scp-style git remotes", () => {
    expect(parseGitHubRepoFromRemote("https://github.com/numberworks/nww-v3.git")).toBe(
      "numberworks/nww-v3",
    );
    expect(parseGitHubRepoFromRemote("git@github.com:numberworks/nww-v3.git")).toBe(
      "numberworks/nww-v3",
    );
    expect(parseGitHubRepoFromRemote("ssh://git@github.com/adamspicedev/margin")).toBe(
      "adamspicedev/margin",
    );
    expect(parseGitHubRepoFromRemote("https://gitlab.com/org/repo.git")).toBeNull();
  });
});

describe("parseSkillFrontmatter", () => {
  it("reads name and description from YAML frontmatter", () => {
    const md = [
      "---",
      "name: code-review",
      'description: "Thorough standards and spec review"',
      "---",
      "",
      "# Review instructions",
    ].join("\n");
    expect(parseSkillFrontmatter(md)).toEqual({
      name: "code-review",
      description: "Thorough standards and spec review",
    });
  });
});

describe("extractLastJsonObject", () => {
  it("ignores warning lines preceding the JSON envelope", () => {
    const stdout = [
      "Ignoring 5 permissions.allow entries from .claude/settings.json",
      '{"is_error":false,"structured_output":{"summary":"ok","recommendedVerdict":"APPROVE","comments":[]}}',
    ].join("\n");
    expect(extractLastJsonObject(stdout)).toEqual({
      is_error: false,
      structured_output: { summary: "ok", recommendedVerdict: "APPROVE", comments: [] },
    });
  });
});

describe("findLocalRepo", () => {
  it("matches a nested repo via .git/config remote url", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "margin-repos-"));
    try {
      const repoDir = path.join(root, "org", "cool-app");
      await fs.mkdir(path.join(repoDir, ".git"), { recursive: true });
      await fs.writeFile(
        path.join(repoDir, ".git", "config"),
        '[remote "origin"]\n\turl = git@github.com:acme/cool-app.git\n',
        "utf8",
      );

      expect(await findLocalRepo(root, "acme/cool-app")).toBe(repoDir);
      expect(await findLocalRepo(root, "acme/missing")).toBeNull();
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});

describe("discoverPluginCacheSkills", () => {
  it("picks the latest plugin version, reads displayName, and flags user plugins", async () => {
    const cacheRoot = await fs.mkdtemp(path.join(os.tmpdir(), "margin-plugins-"));
    try {
      const oldDir = path.join(
        cacheRoot,
        "created-by-me-remote",
        "thorough-pr-review",
        "0.1.0",
        "skills",
        "pr-review",
      );
      const newRoot = path.join(cacheRoot, "created-by-me-remote", "thorough-pr-review", "0.2.0");
      const newSkillDir = path.join(newRoot, "skills", "pr-review");
      await fs.mkdir(oldDir, { recursive: true });
      await fs.mkdir(newSkillDir, { recursive: true });

      await fs.writeFile(
        path.join(newRoot, "plugin.json"),
        JSON.stringify({
          name: "thorough-pr-review",
          extensions: { "com.openai": { interface: { displayName: "Thorough PR Review" } } },
        }),
        "utf8",
      );
      await fs.writeFile(
        path.join(oldDir, "SKILL.md"),
        "---\nname: pr-review\ndescription: Old version\n---\n",
        "utf8",
      );
      await fs.writeFile(
        path.join(newSkillDir, "SKILL.md"),
        "---\nname: pr-review\ndescription: Deep review and simplification\n---\n",
        "utf8",
      );

      const skills = await discoverPluginCacheSkills(cacheRoot, "codex-plugin");
      expect(skills).toHaveLength(1);
      expect(skills[0]).toMatchObject({
        name: "pr-review",
        description: "Deep review and simplification",
        pluginName: "Thorough PR Review",
        source: "codex-plugin",
        isUserPlugin: true,
      });
      expect(skills[0]?.path).toContain(`${path.sep}0.2.0${path.sep}`);
    } finally {
      await fs.rm(cacheRoot, { recursive: true, force: true });
    }
  });
});
