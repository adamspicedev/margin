import type { AiProvider } from "./providers.ts";
// Shapes sent from the server to the dashboard. The server does all the
// GitHub interpretation so the UI only renders decisions.

export type ReviewState = "APPROVED" | "CHANGES_REQUESTED" | "COMMENTED" | "DISMISSED" | "PENDING";

export type CheckState = "SUCCESS" | "FAILURE" | "ERROR" | "PENDING" | "EXPECTED" | "NONE";

export interface Person {
  login: string;
  avatarUrl: string;
}

export interface Commit {
  oid: string;
  committedAt: string;
}

export interface MyReview {
  state: ReviewState;
  submittedAt: string;
  oid: string | null;
}

export type Reviewer =
  | { kind: "user"; login: string; state: ReviewState | "REQUESTED" }
  | { kind: "team"; name: string; state: "REQUESTED" };

export interface ThreadSummary {
  id: string;
  path: string;
  line: number | null;
  url: string;
  isOutdated: boolean;
  lastCommentId: string;
  lastAuthor: string;
  lastBody: string;
  lastAt: string;
  commentCount: number;
}

// "rewritten" means the commit you reviewed is gone (force-push or rebase), so
// the count is commits dated after your review rather than an exact diff.
export type SinceReview =
  | { kind: "exact"; newCommits: number }
  | { kind: "rewritten" | "unknown"; newCommits: number };

export type Reason =
  | { kind: "review-requested"; teams: string[] }
  | { kind: "re-review-requested"; since: SinceReview; myLastState: ReviewState }
  | { kind: "new-commits"; since: SinceReview; myLastState: ReviewState }
  | { kind: "replies-waiting"; threads: ThreadSummary[] }
  | { kind: "changes-requested"; by: string[] }
  | { kind: "unanswered-comments"; threads: ThreadSummary[] }
  | { kind: "checks-failing" }
  | { kind: "merge-conflict" }
  | { kind: "ready-to-merge" }
  | { kind: "awaiting-reviewers"; logins: string[] }
  | { kind: "no-reviewers" };

// waiting: someone is blocked on you as a reviewer
// changed: you reviewed it and it has moved on, but nobody asked you back yet
// mine: pull requests you opened
// quiet: you reviewed it and nothing has changed
export type Bucket = "waiting" | "changed" | "mine" | "quiet";

export interface Alert {
  key: string;
  title: string;
  body: string;
}

export interface PullRequest {
  id: string;
  number: number;
  title: string;
  url: string;
  repo: string;
  author: Person | null;
  isDraft: boolean;
  createdAt: string;
  updatedAt: string;
  headOid: string;
  additions: number;
  deletions: number;
  checks: CheckState;
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  reviewers: Reviewer[];
  unresolvedThreads: number;
  totalCommits: number;
  recentCommits: Commit[];
  myReview: MyReview | null;
}

export interface Item {
  teamRequest?: boolean;
  pr: PullRequest;
  bucket: Bucket;
  reasons: Reason[];
  alerts: Alert[];
}

export interface Dashboard {
  viewer: Person;
  fetchedAt: string;
  rateLimit: { remaining: number; resetAt: string };
  // Searches that matched more PRs than one query returns.
  truncated: { search: "requested" | "reviewed" | "mine"; shown: number; total: number }[];
  items: Item[];
}

export type ApiError = { kind: "auth" | "github" | "unknown"; message: string };

export type AuthStatus =
  | { kind: "signed-in"; login: string; host: string; scopes: string[] }
  | { kind: "signed-out"; message: string }
  | { kind: "missing-cli"; message: string };

export type { AiProvider } from "./providers.ts";

export type SkillChoice = { kind: "builtin" } | { kind: "file"; path: string; name: string };

export type SkillSource = "agents" | "claude" | "codex" | "codex-plugin" | "claude-plugin";

export interface DiscoveredSkill {
  name: string;
  description: string;
  path: string;
  source: SkillSource;
  pluginName?: string;
  isUserPlugin?: boolean;
}

export interface AiProviderInfo {
  id: AiProvider;
  label: string;
  available: boolean;
  loggedIn: boolean | null;
  version: string | null;
  keySource?: "saved" | "environment" | null;
}

export interface AiCapabilities {
  providers: AiProviderInfo[];
  skills: DiscoveredSkill[];
  defaultReposRoot: string;
}

export interface AiReviewConfig {
  provider: AiProvider;
  model?: string;
  models?: Partial<Record<AiProvider, string>>;
  skill: SkillChoice;
  reposRoot: string;
}

export type ReviewSeverity = "critical" | "warning" | "suggestion" | "nit";

export type ReviewEvent = "APPROVE" | "REQUEST_CHANGES" | "COMMENT";

export interface AiReviewComment {
  snippet?: string;
  id: string;
  path: string;
  line: number | null;
  side: "RIGHT" | "LEFT";
  severity: ReviewSeverity;
  title: string;
  body: string;
  diffValid: boolean;
}

export interface AiReviewRequest {
  since?: string;
  repo: string;
  number: number;
  provider: AiProvider;
  model: string;
  skill: SkillChoice;
  reposRoot: string;
}

export interface AiReviewOutput {
  coverage?: { included: string[]; omitted: string[]; unloaded: number };
  since?: string;
  summary: string;
  recommendedVerdict: ReviewEvent;
  comments: AiReviewComment[];
  provider: AiProvider;
  skillLabel: string;
  localRepoPath: string | null;
  commitId: string;
  durationMs: number;
}

export type AiReviewResult = { ok: true; review: AiReviewOutput } | { ok: false; error: string };

export interface SubmitReviewComment {
  path: string;
  line: number | null;
  side: "RIGHT" | "LEFT";
  title: string;
  body: string;
  diffValid: boolean;
}

export interface SubmitReviewRequest {
  repo: string;
  number: number;
  commitId: string;
  event: ReviewEvent;
  body: string;
  comments: SubmitReviewComment[];
}

export type SubmitReviewResult =
  | { ok: true; reviewUrl: string }
  | { ok: false; uncertain?: boolean; error: string };
export interface PastPr {
  reviewed: boolean;
  title: string;
  number: number;
  url: string;
  repository: { nameWithOwner: string };
  state: string;
  updatedAt: string;
}
export interface DetailsInput {
  repo: string;
  number: number;
  head: string;
  since?: string;
}
export interface Details {
  description: string;
  comments: { url: string; login: string; body: string; path?: string }[];
  checks: { name: string; state: string; url?: string }[];
  files: { filename: string; patch?: string; additions: number; deletions: number }[];
  incomplete: boolean;
}
export interface Checkout {
  repo: string;
  number: number;
  head: string;
  target: "Visual Studio Code" | "Cursor" | "Terminal";
}
