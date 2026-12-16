import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiReviewRequest } from "../shared/types.ts";
import { runAiReview } from "./ai.ts";
import { keySource } from "./directReview.ts";

vi.mock("./github.ts", () => ({
  getToken: async () => "github-only",
  envWithCliPaths: () => ({ ...process.env }),
}));

const request: AiReviewRequest = {
  repo: "org/repo",
  number: 17,
  provider: "openai",
  model: "",
  reposRoot: "",
  skill: { kind: "builtin" },
};
const result = JSON.stringify({
  summary: "A finding",
  recommendedVerdict: "COMMENT",
  comments: [
    { path: "file.ts", line: 1, side: "RIGHT", severity: "warning", title: "Issue", body: "Fix" },
  ],
});

const mockNetwork = (reply: Response) => {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    if (!url.startsWith("https://api.github.com/")) return reply;
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer github-only");
    return Response.json(
      url.includes("/files?")
        ? [
            {
              filename: "file.ts",
              status: "modified",
              additions: 1,
              deletions: 1,
              patch: "@@ -1 +1 @@\n-old\n+new",
            },
          ]
        : {
            title: "Test",
            body: "PR description",
            html_url: "https://github.com/org/repo/pull/17",
            additions: 1,
            deletions: 1,
            changed_files: 1,
            head: { sha: "reviewed", ref: "branch" },
            base: { ref: "main" },
          },
    );
  });
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("direct API reviews", () => {
  it("uses only the saved OpenAI key and sends the diff and selected instructions without local paths", async () => {
    vi.stubEnv("OPENAI_API_KEY", "env-only");
    const saved = { has: () => true, read: vi.fn(async () => "openai-only") };
    expect(keySource("openai", saved)).toBe("saved");
    const fetcher = mockNetwork(
      Response.json({
        status: "completed",
        output: [
          { type: "reasoning" },
          { type: "message", content: [{ type: "output_text", text: result }] },
        ],
      }),
    );
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "margin-review-"));
    try {
      await fs.mkdir(path.join(root, ".git"));
      await fs.writeFile(path.join(root, ".git/config"), "url = https://github.com/org/repo.git");
      const skill = { kind: "file" as const, name: "Review", path: path.join(root, "skill.md") };
      await fs.writeFile(skill.path, "Look for subtle issues");
      expect(await runAiReview({ ...request, skill, reposRoot: root }, saved)).toMatchObject({
        ok: true,
        review: {
          provider: "openai",
          commitId: "reviewed",
          localRepoPath: null,
          coverage: { included: ["file.ts"], omitted: [], unloaded: 0 },
          comments: [{ diffValid: true, snippet: expect.stringContaining("R1 +new") }],
        },
      });
      expect(saved.read).toHaveBeenCalledWith("openai");
      expect(fetcher).toHaveBeenCalledTimes(3);
      const [url, init] = fetcher.mock.calls[2]!;
      expect(url).toBe("https://api.openai.com/v1/responses");
      const headers = new Headers(init.headers);
      expect(headers.get("Authorization")).toBe("Bearer openai-only");
      expect(headers.has("x-api-key")).toBe(false);
      expect(init.redirect).toBe("error");
      const body = JSON.parse(init.body as string);
      expect(body).toMatchObject({
        store: false,
        model: "gpt-5-mini",
        text: { format: { strict: true, type: "json_schema" } },
      });
      for (const expected of ["R1 +new", "Look for subtle issues", "PR description"])
        expect(body.input).toContain(expected);
      for (const secret of [root, "github-only", "openai-only", "env-only"])
        expect(init.body).not.toContain(secret);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });

  it("uses the Anthropic key, explicit model and Messages schema", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "anthropic-only");
    vi.stubEnv("OPENAI_API_KEY", "openai-only");
    const fetcher = mockNetwork(
      Response.json({ stop_reason: "end_turn", content: [{ type: "text", text: result }] }),
    );
    expect(
      await runAiReview({ ...request, provider: "anthropic", model: " custom-model " }),
    ).toMatchObject({
      ok: true,
      review: { provider: "anthropic", summary: "A finding" },
    });
    const [url, init] = fetcher.mock.calls[2]!;
    expect(url).toBe("https://api.anthropic.com/v1/messages");
    const headers = new Headers(init.headers);
    expect(headers.get("x-api-key")).toBe("anthropic-only");
    expect(headers.has("Authorization")).toBe(false);
    expect(JSON.parse(init.body as string)).toMatchObject({
      model: "custom-model",
      messages: [{ role: "user", content: expect.stringContaining("R1 +new") }],
      output_config: { format: { type: "json_schema" } },
    });
    expect(init.body).not.toContain('"minimum"');
  });

  it("requires the selected key before fetching a PR", async () => {
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("ANTHROPIC_API_KEY", "different-provider");
    const fetcher = mockNetwork(Response.json({}));
    expect(await runAiReview(request)).toMatchObject({
      ok: false,
      error: expect.stringContaining("OPENAI_API_KEY"),
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("never echoes API error bodies or falls back to another provider", async () => {
    vi.stubEnv("OPENAI_API_KEY", "key");
    const fetcher = mockNetwork(Response.json({ error: "private-content" }, { status: 401 }));
    const failure = await runAiReview(request);
    expect(failure).toMatchObject({ ok: false, error: expect.stringContaining("401") });
    expect(JSON.stringify(failure)).not.toContain("private-content");
    expect(fetcher).toHaveBeenCalledTimes(3);
  });

  it("rejects truncated output even if it contains valid JSON", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "key");
    mockNetwork(
      Response.json({ stop_reason: "max_tokens", content: [{ type: "text", text: result }] }),
    );
    expect(await runAiReview({ ...request, provider: "anthropic" })).toMatchObject({ ok: false });
  });
});

it("retries only inherited unsupported Codex models and strips GitHub environment variables", async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "margin-cli-"));
  try {
    mockNetwork(Response.json({}));
    vi.stubEnv("PATH", root);
    vi.stubEnv("GH_TOKEN", "github-only");
    vi.stubEnv("GITHUB_TOKEN", "github-only");
    await fs.writeFile(
      path.join(root, "codex"),
      `#!/bin/sh
/bin/cat >/dev/null
if [ -n "$GH_TOKEN$GITHUB_TOKEN" ]; then exit 2; fi
if [ "$2" != "--ignore-user-config" ]; then
  echo "ERROR: The 'gpt-6.3-astra' model is not supported when using Codex with a ChatGPT account." >&2
  exit 1
fi
[ "$3" = "--json" ] || exit 3
echo '{"type":"turn.started"}'
echo '{"type":"item.started","item":{"type":"command_execution","command":"rg secret file.ts"}}'
echo '{"type":"item.completed","item":{"type":"agent_message","text":"private"}}'
while [ "$1" != "-o" ] && [ "$#" -gt 0 ]; do shift; done
echo '${result}' > "$2"
`,
      { mode: 0o700 },
    );
    const progress = vi.fn();
    expect(await runAiReview({ ...request, provider: "codex" }, undefined, progress)).toMatchObject(
      {
        ok: true,
        review: { provider: "codex" },
      },
    );
    expect(progress.mock.calls.flat().slice(2)).toEqual([
      { stage: "retrying" },
      { stage: "reviewing" },
      { stage: "tool", action: "search", file: "file.ts" },
      { stage: "checking" },
    ]);
    expect(await runAiReview({ ...request, provider: "codex", model: "explicit" })).toMatchObject({
      ok: false,
      error: expect.stringContaining("Settings"),
    });
  } finally {
    await fs.rm(root, { recursive: true, force: true });
  }
});

const eventStream = (...events: object[]) => {
  const bytes = new TextEncoder().encode(
    events.map((event) => `data: ${JSON.stringify(event)}\r\n\r\n`).join(""),
  );
  const stream = new ReadableStream({
    start(controller) {
      for (let i = 0; i < bytes.length; i += 7) controller.enqueue(bytes.slice(i, i + 7));
      controller.close();
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream; charset=utf-8" } });
};

describe("live review progress", () => {
  it.each(["anthropic", "openai"] as const)(
    "streams safe %s updates and validates the final message",
    async (provider) => {
      vi.stubEnv(provider === "openai" ? "OPENAI_API_KEY" : "ANTHROPIC_API_KEY", "private-key");
      const text = result.replace("A finding", "A finding ✓");
      const events =
        provider === "openai"
          ? [
              { type: "response.created" },
              { type: "response.output_text.delta", delta: text },
              {
                type: "response.completed",
                response: {
                  status: "completed",
                  output: [{ type: "message", content: [{ type: "output_text", text }] }],
                },
              },
            ]
          : [
              { type: "message_start" },
              {
                type: "content_block_delta",
                delta: { type: "thinking_delta", thinking: "private" },
              },
              { type: "content_block_delta", delta: { type: "text_delta", text } },
              { type: "message_delta", delta: { stop_reason: "end_turn" } },
              { type: "message_stop" },
            ];
      const fetcher = mockNetwork(eventStream(...events));
      const progress = vi.fn();
      expect(await runAiReview({ ...request, provider }, undefined, progress)).toMatchObject({
        ok: true,
        review: { summary: "A finding ✓" },
      });
      expect(JSON.parse(fetcher.mock.calls[2]![1].body as string).stream).toBe(true);
      expect(progress.mock.calls.flat()).toEqual([
        { stage: "fetching" },
        { stage: "context", changedFiles: 1, additions: 1, deletions: 1, local: false },
        { stage: "reviewing" },
        { stage: "writing", characters: text.length },
        { stage: "checking" },
      ]);

      mockNetwork(eventStream(...events.slice(0, -1)));
      expect(await runAiReview({ ...request, provider }, undefined, progress)).toMatchObject({
        ok: false,
      });
    },
  );

  it("keeps Claude tool inputs private and picks the result even with trailing events", async () => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "margin-claude-"));
    try {
      mockNetwork(Response.json({}));
      vi.stubEnv("PATH", root);
      await fs.writeFile(
        path.join(root, "claude"),
        `#!/bin/sh
/bin/cat >/dev/null
[ "$3" = "stream-json" ] && [ "$4" = "--verbose" ] || exit 1
echo 'warning'
echo '{"type":"system","subtype":"init"}'
echo '{"type":"assistant","message":{"content":[{"type":"text","text":"private"},{"type":"tool_use","name":"Read","input":{"file_path":"file.ts"}},{"type":"tool_use","name":"Grep","input":{"path":"/private/local","pattern":"secret"}}]}}'
echo '{"type":"result","structured_output":${result}}'
echo '{"type":"system","subtype":"notification"}'
`,
        { mode: 0o700 },
      );
      const progress = vi.fn();
      expect(
        await runAiReview({ ...request, provider: "claude" }, undefined, progress),
      ).toMatchObject({ ok: true, review: { summary: "A finding" } });
      expect(progress.mock.calls.flat().slice(2)).toEqual([
        { stage: "reviewing" },
        { stage: "tool", action: "read", file: "file.ts" },
        { stage: "tool", action: "search" },
        { stage: "checking" },
      ]);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
