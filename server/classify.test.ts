import { describe, expect, it } from "vitest";
import { classify, sinceReview } from "./classify.ts";
import type { PrNode } from "./github.ts";

const viewer = "me";

type Comment = { login: string; id?: string };

const thread = (args: {
  comments: Comment[];
  isResolved?: boolean;
}): PrNode["reviewThreads"]["nodes"][number] => ({
  id: `thread-${args.comments.map((c) => c.login).join("-")}`,
  isResolved: args.isResolved ?? false,
  isOutdated: false,
  path: "src/app.ts",
  line: 10,
  comments: {
    totalCount: args.comments.length,
    nodes: args.comments.map((c, i) => ({
      id: c.id ?? `c${i}`,
      url: `https://github.com/o/r/pull/1#c${i}`,
      body: `comment ${i}`,
      createdAt: "2026-12-01T00:00:00Z",
      author: { login: c.login },
    })),
  },
});

const makeNode = (overrides: Partial<PrNode> = {}): PrNode => ({
  id: "pr1",
  number: 1,
  title: "Add a thing",
  url: "https://github.com/o/r/pull/1",
  isDraft: false,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-02T00:00:00Z",
  additions: 10,
  deletions: 2,
  headRefOid: "c3",
  mergeable: "MERGEABLE",
  mergeStateStatus: "CLEAN",
  reviewDecision: null,
  author: { login: "alice", avatarUrl: "" },
  repository: { nameWithOwner: "o/r" },
  commits: {
    totalCount: 3,
    nodes: ["c1", "c2", "c3"].map((oid, i) => ({
      commit: {
        oid,
        committedDate: `2026-12-0${i + 1}T12:00:00Z`,
        statusCheckRollup: { state: "SUCCESS" },
      },
    })),
  },
  reviewRequests: { nodes: [] },
  latestOpinionatedReviews: { nodes: [] },
  latestReviews: { nodes: [] },
  myReviews: { nodes: [] },
  reviewThreads: { totalCount: 0, nodes: [] },
  ...overrides,
});

const kinds = (node: PrNode, requested = false) =>
  classify({ node, viewer, requested }).reasons.map((r) => r.kind);

describe("classify as reviewer", () => {
  it("flags a first review request", () => {
    const node = makeNode({
      reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: viewer } }] },
    });
    const item = classify({ node, viewer, requested: true });
    expect(item.bucket).toBe("waiting");
    expect(item.reasons).toEqual([{ kind: "review-requested", teams: [] }]);
  });

  it("names the team when the request came through a team", () => {
    const node = makeNode({
      reviewRequests: { nodes: [{ requestedReviewer: { __typename: "Team", name: "frontend" } }] },
    });
    expect(classify({ node, viewer, requested: true }).reasons).toEqual([
      { kind: "review-requested", teams: ["frontend"] },
    ]);
  });

  it("treats a request after an earlier review as a re-review with a commit count", () => {
    const node = makeNode({
      reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: viewer } }] },
      myReviews: {
        nodes: [
          {
            state: "CHANGES_REQUESTED",
            submittedAt: "2026-12-01T13:00:00Z",
            commit: { oid: "c1" },
          },
        ],
      },
    });
    const item = classify({ node, viewer, requested: true });
    expect(item.reasons[0]).toEqual({
      kind: "re-review-requested",
      since: { kind: "exact", newCommits: 2 },
      myLastState: "CHANGES_REQUESTED",
    });
    expect(item.bucket).toBe("waiting");
  });

  it("marks reviewed PRs with new commits as changed, not waiting", () => {
    const node = makeNode({
      myReviews: {
        nodes: [{ state: "APPROVED", submittedAt: "2026-12-02T13:00:00Z", commit: { oid: "c2" } }],
      },
    });
    const item = classify({ node, viewer, requested: false });
    expect(item.bucket).toBe("changed");
    expect(item.alerts[0]?.key).toBe("pr1:commits:c3");
  });

  it("keeps reviewed PRs at your commit quiet", () => {
    const node = makeNode({
      myReviews: {
        nodes: [{ state: "APPROVED", submittedAt: "2026-12-03T13:00:00Z", commit: { oid: "c3" } }],
      },
    });
    expect(classify({ node, viewer, requested: false }).bucket).toBe("quiet");
  });

  it("surfaces unresolved threads you joined where someone else spoke last", () => {
    const node = makeNode({
      myReviews: {
        nodes: [{ state: "COMMENTED", submittedAt: "2026-12-03T13:00:00Z", commit: { oid: "c3" } }],
      },
      reviewThreads: {
        totalCount: 4,
        nodes: [
          thread({ comments: [{ login: viewer }, { login: "alice", id: "reply" }] }),
          thread({ comments: [{ login: "alice" }, { login: viewer }] }),
          thread({ comments: [{ login: viewer }, { login: "alice" }], isResolved: true }),
          thread({ comments: [{ login: "bob" }, { login: "alice" }] }),
        ],
      },
    });
    const item = classify({ node, viewer, requested: false });
    expect(item.bucket).toBe("waiting");
    expect(item.reasons).toHaveLength(1);
    const reason = item.reasons[0];
    expect(
      reason?.kind === "replies-waiting" && reason.threads.map((t) => t.lastCommentId),
    ).toEqual(["reply"]);
  });
});

describe("classify as author", () => {
  const mine = (overrides: Partial<PrNode>) =>
    makeNode({ author: { login: viewer, avatarUrl: "" }, ...overrides });

  it("collects changes requested, unanswered comments, failing checks and conflicts", () => {
    const node = mine({
      mergeable: "CONFLICTING",
      latestOpinionatedReviews: {
        nodes: [{ state: "CHANGES_REQUESTED", author: { login: "bob" } }],
      },
      reviewThreads: { totalCount: 1, nodes: [thread({ comments: [{ login: "bob" }] })] },
      commits: {
        totalCount: 1,
        nodes: [
          {
            commit: {
              oid: "c3",
              committedDate: "2026-12-01T00:00:00Z",
              statusCheckRollup: { state: "FAILURE" },
            },
          },
        ],
      },
    });
    expect(kinds(node)).toEqual([
      "changes-requested",
      "unanswered-comments",
      "checks-failing",
      "merge-conflict",
    ]);
    expect(classify({ node, viewer, requested: false }).bucket).toBe("mine");
  });

  it("calls an approved, green, mergeable PR ready to merge", () => {
    const node = mine({
      latestOpinionatedReviews: { nodes: [{ state: "APPROVED", author: { login: "bob" } }] },
    });
    expect(kinds(node)).toEqual(["ready-to-merge"]);
  });

  it("respects branch rules and pending reviewers", () => {
    const approved = {
      latestOpinionatedReviews: {
        nodes: [{ state: "APPROVED" as const, author: { login: "sam" } }],
      },
    };
    for (const extra of [
      { mergeStateStatus: "BLOCKED" },
      { reviewDecision: "REVIEW_REQUIRED" },
      { reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "jo" } }] } },
    ]) {
      expect(kinds(mine({ ...approved, ...extra }))).not.toContain("ready-to-merge");
    }
  });

  it("lets a re-request outrank an earlier approval in the reviewer list", () => {
    const node = mine({
      reviewRequests: { nodes: [{ requestedReviewer: { __typename: "User", login: "bob" } }] },
      latestOpinionatedReviews: { nodes: [{ state: "APPROVED", author: { login: "bob" } }] },
    });
    expect(kinds(node)).toEqual(["awaiting-reviewers"]);
  });

  it("notes when nobody has been asked to review", () => {
    expect(kinds(mine({}))).toEqual(["no-reviewers"]);
  });
});

describe("sinceReview", () => {
  const commits = [
    { oid: "a", committedAt: "2026-12-01T00:00:00Z" },
    { oid: "b", committedAt: "2026-12-03T00:00:00Z" },
  ];

  it("falls back to dates when the reviewed commit was rewritten", () => {
    const review = { state: "APPROVED" as const, submittedAt: "2026-12-02T00:00:00Z", oid: "gone" };
    expect(sinceReview({ review, headOid: "b", commits, totalCommits: 50 }).kind).toBe("unknown");
    expect(sinceReview({ review, headOid: "b", commits })).toEqual({
      kind: "rewritten",
      newCommits: 1,
    });
  });
});

it("distinguishes team and direct requests at the same commit", () => {
  const node = makeNode();
  const team = classify({ node, viewer, requested: true });
  node.reviewRequests.nodes.push({ requestedReviewer: { __typename: "User", login: viewer } });
  const direct = classify({ node, viewer, requested: true });
  expect(team.alerts[0]?.key).toBe("pr1:requested:team");
  expect(direct.alerts[0]?.key).toBe("pr1:requested:direct");
});
