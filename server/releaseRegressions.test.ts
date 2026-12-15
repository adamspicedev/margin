import { afterEach, it, expect, vi } from "vitest";
import { compareFiles, fetchPrForReview, submitPullRequestReview } from "./githubReview.ts";
import { runAiReview } from "./ai.ts";
vi.mock("./github.ts", () => ({
  getToken: async () => "test",
  envWithCliPaths: () => ({ ...process.env }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});
const head = "a".repeat(40);
const base = "b".repeat(40);
const pr = { repo: "org/repo", number: 17 };
const detail = {
  title: "Test",
  body: "",
  html_url: "https://github.com/org/repo/pull/17",
  additions: 1,
  deletions: 1,
  changed_files: 1,
  head: { sha: head, ref: "branch" },
  base: { ref: "main" },
  state: "open",
};
const submission = {
  ...pr,
  commitId: head,
  event: "COMMENT" as const,
  body: "feedback",
  comments: [],
};
const file = { filename: "a.ts", status: "modified", additions: 1, deletions: 1 };
it("never posts a review for a superseded commit", async () => {
  const fetcher = vi.fn().mockResolvedValue(Response.json(detail));
  vi.stubGlobal("fetch", fetcher);
  expect(await submitPullRequestReview({ ...submission, commitId: base })).toMatchObject({
    ok: false,
    uncertain: false,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it("reports an ambiguous result if GitHub disconnects after receiving the POST", async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(detail))
    .mockRejectedValueOnce(new Error("disconnected"));
  vi.stubGlobal("fetch", fetcher);
  expect(await submitPullRequestReview(submission)).toMatchObject({ ok: false, uncertain: true });
  expect(fetcher).toHaveBeenCalledTimes(2);
});
it("rejects unrelated comparison bases and no-patch reviews", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(Response.json({ status: "diverged", files: [] }))
      .mockResolvedValueOnce(Response.json(detail))
      .mockResolvedValueOnce(Response.json([file])),
  );
  await expect(compareFiles(pr.repo, base, head)).rejects.toThrow("full PR diff");
  await expect(fetchPrForReview(pr)).rejects.toThrow("No code patches");
});
it("preserves the incremental position in body-only feedback", async () => {
  vi.stubEnv("OPENAI_API_KEY", "fake-key");
  const text = JSON.stringify({
    summary: "test",
    recommendedVerdict: "COMMENT",
    comments: [
      { path: "a.ts", line: 3, side: "LEFT", severity: "warning", title: "issue", body: "explain" },
    ],
  });
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json(detail))
    .mockResolvedValueOnce(Response.json([{ ...file, patch: "@@ -1 +1 @@\n-before\n+new" }]))
    .mockResolvedValueOnce(
      Response.json({
        status: "ahead",
        files: [{ ...file, patch: "@@ -3 +3 @@\n-intermediate\n+after" }],
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        status: "completed",
        output: [{ type: "message", content: [{ type: "output_text", text }] }],
      }),
    );
  vi.stubGlobal("fetch", fetcher);
  const result = await runAiReview({
    ...pr,
    provider: "openai",
    model: "",
    reposRoot: "",
    skill: { kind: "builtin" },
    since: base,
  });
  expect(result).toMatchObject({
    ok: true,
    review: {
      since: base,
      comments: [
        {
          side: "LEFT",
          line: 3,
          diffValid: false,
          snippet: expect.stringContaining("intermediate"),
        },
      ],
    },
  });
  expect(fetcher.mock.calls.at(-1)?.[1].body).not.toContain("-before");
});
