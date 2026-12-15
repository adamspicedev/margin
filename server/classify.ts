import type {
  Alert,
  Bucket,
  CheckState,
  Item,
  MyReview,
  PullRequest,
  Reason,
  Reviewer,
  SinceReview,
  ThreadSummary,
} from "../shared/types.ts";
import type { DashboardData, PrNode } from "./github.ts";

const checkStates: readonly string[] = [
  "SUCCESS",
  "FAILURE",
  "ERROR",
  "PENDING",
  "EXPECTED",
] satisfies CheckState[];

const isCheckState = (state: string): state is CheckState => checkStates.includes(state);

const toCheckState = (state: string | undefined): CheckState =>
  state !== undefined && isCheckState(state) ? state : "NONE";

const toThread = (thread: PrNode["reviewThreads"]["nodes"][number]): ThreadSummary | null => {
  const last = thread.comments.nodes.at(-1);
  if (!last) return null;
  return {
    id: thread.id,
    path: thread.path,
    line: thread.line,
    url: last.url,
    isOutdated: thread.isOutdated,
    lastCommentId: last.id,
    lastAuthor: last.author?.login ?? "ghost",
    lastBody: last.body,
    lastAt: last.createdAt,
    commentCount: thread.comments.totalCount,
  };
};

const toReviewers = (node: PrNode): Reviewer[] => {
  const requested = node.reviewRequests.nodes.flatMap(({ requestedReviewer: r }): Reviewer[] => {
    if (r && "login" in r) return [{ kind: "user", login: r.login, state: "REQUESTED" }];
    if (r && "name" in r) return [{ kind: "team", name: r.name, state: "REQUESTED" }];
    return [];
  });
  const requestedLogins = new Set(requested.flatMap((r) => (r.kind === "user" ? [r.login] : [])));

  // Opinionated reviews (approve / request changes) outrank plain comments
  // from the same person; a pending re-request outranks both.
  const byLogin = new Map<string, Reviewer>();
  for (const review of [...node.latestReviews.nodes, ...node.latestOpinionatedReviews.nodes]) {
    const login = review.author?.login;
    if (login && !requestedLogins.has(login) && login !== node.author?.login) {
      byLogin.set(login, { kind: "user", login, state: review.state });
    }
  }
  return [...requested, ...byLogin.values()];
};

const toMyReview = (node: PrNode): MyReview | null => {
  const review = node.myReviews.nodes.at(-1);
  if (!review?.submittedAt) return null;
  return { state: review.state, submittedAt: review.submittedAt, oid: review.commit?.oid ?? null };
};

export const sinceReview = (args: {
  review: MyReview;
  headOid: string;
  totalCommits?: number;
  commits: PullRequest["recentCommits"];
}): SinceReview => {
  const { review, headOid, commits } = args;
  if (review.oid === headOid) return { kind: "exact", newCommits: 0 };
  const index = commits.findIndex((c) => c.oid === review.oid);
  if (index >= 0) return { kind: "exact", newCommits: commits.length - 1 - index };
  const reviewedAt = Date.parse(review.submittedAt);
  return {
    kind:
      !review.oid || (args.totalCommits ?? commits.length) > commits.length
        ? "unknown"
        : "rewritten",
    newCommits: Math.max(
      review.oid ? 1 : 0,
      commits.filter((c) => Date.parse(c.committedAt) > reviewedAt).length,
    ),
  };
};

const toPullRequest = (node: PrNode): PullRequest => {
  const lastCommit = node.commits.nodes.at(-1)?.commit;
  return {
    id: node.id,
    number: node.number,
    title: node.title,
    url: node.url,
    repo: node.repository.nameWithOwner,
    author: node.author,
    isDraft: node.isDraft,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    headOid: node.headRefOid,
    additions: node.additions,
    deletions: node.deletions,
    checks: toCheckState(lastCommit?.statusCheckRollup?.state),
    mergeable: node.mergeable,
    reviewers: toReviewers(node),
    unresolvedThreads: node.reviewThreads.nodes.filter((t) => !t.isResolved).length,
    totalCommits: node.commits.totalCount,
    recentCommits: node.commits.nodes.map(({ commit }) => ({
      oid: commit.oid,
      committedAt: commit.committedDate,
    })),
    myReview: toMyReview(node),
  };
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

const describeSince = (since: SinceReview) =>
  since.kind === "exact"
    ? `${plural(since.newCommits, "new commit")} since your review`
    : since.kind === "unknown"
      ? "updated since review (commit history incomplete)"
      : `rebased or force-pushed since your review`;

const toAlerts = (args: { pr: PullRequest; reasons: Reason[]; teamRequest: boolean }): Alert[] => {
  const { pr, reasons } = args;
  const scope = args.teamRequest ? "team" : "direct";
  const title = `${pr.repo}#${pr.number}`;
  return reasons.flatMap((reason): Alert[] => {
    switch (reason.kind) {
      case "review-requested":
        return [
          {
            key: `${pr.id}:requested:${scope}`,
            title: `Review requested · ${title}`,
            body: pr.title,
          },
        ];
      case "re-review-requested":
        return [
          {
            key: `${pr.id}:rereview:${scope}:${pr.headOid}`,
            title: `Re-review requested · ${title}`,
            body: pr.title,
          },
        ];
      case "new-commits":
        return [
          {
            key: `${pr.id}:commits:${pr.headOid}`,
            title: `New commits · ${title}`,
            body: `${pr.title} — ${describeSince(reason.since)}`,
          },
        ];
      case "replies-waiting":
      case "unanswered-comments":
        return reason.threads.map((t) => ({
          key: `${pr.id}:reply:${t.lastCommentId}`,
          title: `${t.lastAuthor} replied · ${title}`,
          body: t.lastBody.slice(0, 140),
        }));
      case "changes-requested":
        return reason.by.map((login) => ({
          key: `${pr.id}:changes:${login}:${pr.headOid}`,
          title: `Changes requested · ${title}`,
          body: `${login} requested changes on ${pr.title}`,
        }));
      case "checks-failing":
        return [
          {
            key: `${pr.id}:checks:${pr.headOid}`,
            title: `Checks failing · ${title}`,
            body: pr.title,
          },
        ];
      case "merge-conflict":
        return [
          {
            key: `${pr.id}:conflict:${pr.headOid}`,
            title: `Merge conflict · ${title}`,
            body: pr.title,
          },
        ];
      case "ready-to-merge":
        return [
          {
            key: `${pr.id}:ready:${pr.headOid}`,
            title: `Ready to merge · ${title}`,
            body: pr.title,
          },
        ];
      case "awaiting-reviewers":
      case "no-reviewers":
        return [];
      default: {
        const exhaustive: never = reason;
        return exhaustive;
      }
    }
  });
};

const reviewerReasons = (args: {
  node: PrNode;
  pr: PullRequest;
  viewer: string;
  requested: boolean;
}): Reason[] => {
  const { node, pr, viewer, requested } = args;
  const reasons: Reason[] = [];
  const directlyRequested = pr.reviewers.some(
    (r) => r.kind === "user" && r.login === viewer && r.state === "REQUESTED",
  );
  const teams = pr.reviewers.flatMap((r) => (r.kind === "team" ? [r.name] : []));
  const review = pr.myReview;
  const since = review
    ? sinceReview({
        review,
        headOid: pr.headOid,
        commits: pr.recentCommits,
        totalCommits: pr.totalCommits,
      })
    : null;

  if ((requested || directlyRequested) && review && since) {
    reasons.push({ kind: "re-review-requested", since, myLastState: review.state });
  }
  if ((requested || directlyRequested) && !review) {
    reasons.push({ kind: "review-requested", teams: directlyRequested ? [] : teams });
  }
  if (!requested && !directlyRequested && review && since && since.newCommits > 0) {
    reasons.push({ kind: "new-commits", since, myLastState: review.state });
  }

  // Threads you took part in where someone else spoke last.
  const threads = node.reviewThreads.nodes.flatMap((t) => {
    const joined = t.comments.nodes.some((c) => c.author?.login === viewer);
    const summary = toThread(t);
    return !t.isResolved && joined && summary && summary.lastAuthor !== viewer ? [summary] : [];
  });
  if (threads.length) reasons.push({ kind: "replies-waiting", threads });
  return reasons;
};

const authorReasons = (args: { node: PrNode; pr: PullRequest; viewer: string }): Reason[] => {
  const { node, pr, viewer } = args;
  const reasons: Reason[] = [];
  const changesBy = pr.reviewers.flatMap((r) =>
    r.kind === "user" && r.state === "CHANGES_REQUESTED" ? [r.login] : [],
  );
  if (changesBy.length) reasons.push({ kind: "changes-requested", by: changesBy });

  const threads = node.reviewThreads.nodes.flatMap((t) => {
    const summary = toThread(t);
    return !t.isResolved && summary && summary.lastAuthor !== viewer ? [summary] : [];
  });
  if (threads.length) reasons.push({ kind: "unanswered-comments", threads });

  if (pr.checks === "FAILURE" || pr.checks === "ERROR") reasons.push({ kind: "checks-failing" });
  if (pr.mergeable === "CONFLICTING") reasons.push({ kind: "merge-conflict" });

  const approved = pr.reviewers.some((r) => r.state === "APPROVED");
  const checksOk = pr.checks === "SUCCESS" || pr.checks === "NONE";
  if (
    approved &&
    node.mergeStateStatus === "CLEAN" &&
    (node.reviewDecision === "APPROVED" || node.reviewDecision === null) &&
    node.reviewThreads.totalCount === node.reviewThreads.nodes.length &&
    !pr.unresolvedThreads &&
    !pr.reviewers.some((r) => r.state === "REQUESTED") &&
    !changesBy.length &&
    !threads.length &&
    checksOk &&
    pr.mergeable === "MERGEABLE" &&
    !pr.isDraft
  ) {
    reasons.push({ kind: "ready-to-merge" });
  }

  const pending = pr.reviewers.flatMap((r) =>
    r.state === "REQUESTED" ? [r.kind === "user" ? r.login : r.name] : [],
  );
  if (pending.length) reasons.push({ kind: "awaiting-reviewers", logins: pending });
  if (!pr.reviewers.length && !pr.isDraft) reasons.push({ kind: "no-reviewers" });
  return reasons;
};

const toBucket = (args: { mine: boolean; reasons: Reason[] }): Bucket => {
  if (args.mine) return "mine";
  const kinds = new Set(args.reasons.map((r) => r.kind));
  if (
    kinds.has("review-requested") ||
    kinds.has("re-review-requested") ||
    kinds.has("replies-waiting")
  )
    return "waiting";
  if (kinds.has("new-commits")) return "changed";
  return "quiet";
};

export const classify = (args: { node: PrNode; viewer: string; requested: boolean }): Item => {
  const { node, viewer, requested } = args;
  const pr = toPullRequest(node);
  const mine = node.author?.login === viewer;
  const reasons = mine
    ? authorReasons({ node, pr, viewer })
    : reviewerReasons({ node, pr, viewer, requested });
  const teamRequest =
    requested &&
    !pr.reviewers.some((r) => r.kind === "user" && r.login === viewer && r.state === "REQUESTED");
  return {
    teamRequest,
    pr,
    bucket: toBucket({ mine, reasons }),
    reasons,
    alerts: toAlerts({ pr, reasons, teamRequest }),
  };
};

export const buildItems = (data: DashboardData) => {
  const viewer = data.viewer.login;
  const requestedIds = new Set(data.requested.nodes.map((n) => n.id));
  const unique = new Map<string, PrNode>();
  for (const node of [...data.requested.nodes, ...data.reviewed.nodes, ...data.mine.nodes])
    unique.set(node.id, node);
  return [...unique.values()].map((node) =>
    classify({ node, viewer, requested: requestedIds.has(node.id) }),
  );
};
