import { describe, expect, it } from "vitest";
import { buildReviewPayload } from "./githubReview.ts";

describe("buildReviewPayload", () => {
  it("routes diffValid comments inline and moves non-diff comments into the review body", () => {
    const payload = buildReviewPayload({
      repo: "owner/repo",
      number: 42,
      commitId: "deadbeef",
      event: "COMMENT",
      body: "Overall looks solid.",
      comments: [
        {
          path: "src/app.ts",
          line: 14,
          side: "RIGHT",
          title: "Check null guard",
          body: "user can be undefined here.",
          diffValid: true,
        },
        {
          path: "src/other.ts",
          line: 120,
          side: "RIGHT",
          title: "Update caller",
          body: "Caller outside diff also relies on old signature.",
          diffValid: false,
        },
      ],
    });

    expect(payload.commit_id).toBe("deadbeef");
    expect(payload.comments).toEqual([
      {
        path: "src/app.ts",
        line: 14,
        side: "RIGHT",
        body: "**Check null guard**\n\nuser can be undefined here.",
      },
    ]);
    expect(payload.body).toContain("Overall looks solid.");
    expect(payload.body).toContain("### Additional notes");
    expect(payload.body).toContain("**`src/other.ts:120`** — **Update caller**");
  });
});
