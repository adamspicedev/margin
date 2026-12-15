import { execFile } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import type { AuthStatus } from "../shared/types.ts";

const execFileAsync = promisify(execFile);

export class GitHubAuthError extends Error {}
export class GitHubApiError extends Error {}

let cachedToken: string | null = null;

// Packaged macOS GUI apps don't inherit Homebrew's or ~/.local/bin PATH from the shell.
const extraBinDirs = [
  path.join(os.homedir(), ".local/bin"),
  "/opt/homebrew/bin",
  "/usr/local/bin",
  "/usr/bin",
];

const pathWithBrew = () => {
  const current = process.env.PATH ?? "";
  const parts = current.split(":").filter(Boolean);
  for (const dir of extraBinDirs) {
    if (!parts.includes(dir)) parts.push(dir);
  }
  return parts.join(":");
};

export const envWithCliPaths = () => ({ ...process.env, PATH: pathWithBrew() });

// Borrow the gh CLI's login so there is no token to create or store.
export const getToken = async () => {
  if (cachedToken) return cachedToken;
  try {
    const { stdout } = await execFileAsync("gh", ["auth", "token"], { env: envWithCliPaths() });
    const token = stdout.trim();
    if (token) {
      cachedToken = token;
      return token;
    }
  } catch {
    // fall through to the auth error below
  }
  throw new GitHubAuthError(
    "Could not get a token from the GitHub CLI. Run `gh auth login`, then refresh.",
  );
};

const graphqlResponse = z.object({
  data: z.unknown().optional(),
  errors: z.array(z.object({ message: z.string() })).optional(),
});

export const graphql = async (args: {
  query: string;
  variables?: Record<string, unknown>;
  signal?: AbortSignal;
  retried?: boolean;
}): Promise<unknown> => {
  const token = await getToken();
  const res = await fetch("https://api.github.com/graphql", {
    signal: args.signal,
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "pr-monitor",
    },
    body: JSON.stringify({ query: args.query, variables: args.variables ?? {} }),
  });

  // gh may have refreshed or rotated its token since we cached it.
  if (res.status === 401 && !args.retried) {
    cachedToken = null;
    return graphql({ ...args, retried: true });
  }
  if (res.status === 401)
    throw new GitHubAuthError("GitHub rejected the gh CLI token. Run `gh auth login` again.");
  // GitHub GraphQL occasionally returns transient 502/503/504 on large search queries.
  if ((res.status === 502 || res.status === 503 || res.status === 504) && !args.retried) {
    return graphql({ ...args, retried: true });
  }
  if (!res.ok) throw new GitHubApiError(`GitHub returned ${res.status} ${res.statusText}`);

  const body = graphqlResponse.parse(await res.json());
  if (body.errors?.length) throw new GitHubApiError(body.errors.map((e) => e.message).join("; "));
  return body.data;
};

const actor = z.object({ login: z.string(), avatarUrl: z.string().optional() }).nullable();

const reviewState = z.enum(["APPROVED", "CHANGES_REQUESTED", "COMMENTED", "DISMISSED", "PENDING"]);

const commentNode = z.object({
  id: z.string(),
  url: z.string(),
  body: z.string(),
  createdAt: z.string(),
  author: actor,
});

const threadNode = z.object({
  id: z.string(),
  isResolved: z.boolean(),
  isOutdated: z.boolean(),
  path: z.string(),
  line: z.number().nullable(),
  comments: z.object({ totalCount: z.number(), nodes: z.array(commentNode) }),
});

const requestedReviewer = z
  .union([
    z.object({ __typename: z.literal("User"), login: z.string() }),
    z.object({ __typename: z.literal("Team"), name: z.string() }),
    z.object({ __typename: z.string() }),
  ])
  .nullable();

export const prNode = z.object({
  id: z.string(),
  number: z.number(),
  title: z.string(),
  url: z.string(),
  isDraft: z.boolean(),
  createdAt: z.string(),
  updatedAt: z.string(),
  additions: z.number(),
  deletions: z.number(),
  headRefOid: z.string(),
  mergeStateStatus: z.string().nullable().optional(),
  reviewDecision: z.string().nullable().optional(),
  mergeable: z.enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
  author: z.object({ login: z.string(), avatarUrl: z.string() }).nullable(),
  repository: z.object({ nameWithOwner: z.string() }),
  commits: z.object({
    totalCount: z.number(),
    nodes: z.array(
      z.object({
        commit: z.object({
          oid: z.string(),
          committedDate: z.string(),
          statusCheckRollup: z.object({ state: z.string() }).nullable(),
        }),
      }),
    ),
  }),
  reviewRequests: z.object({ nodes: z.array(z.object({ requestedReviewer })) }),
  latestOpinionatedReviews: z.object({
    nodes: z.array(z.object({ state: reviewState, author: actor })),
  }),
  latestReviews: z.object({ nodes: z.array(z.object({ state: reviewState, author: actor })) }),
  myReviews: z.object({
    nodes: z.array(
      z.object({
        state: reviewState,
        submittedAt: z.string().nullable(),
        commit: z.object({ oid: z.string() }).nullable(),
      }),
    ),
  }),
  reviewThreads: z.object({ totalCount: z.number(), nodes: z.array(threadNode) }),
});

export type PrNode = z.infer<typeof prNode>;

// Search returns a union; anything that isn't a PullRequest comes back as {}.
const searchResult = z.object({
  issueCount: z.number(),
  pageInfo: z.object({ hasNextPage: z.boolean(), endCursor: z.string().nullable() }).optional(),
  nodes: z.array(z.unknown()).transform((nodes) =>
    nodes.flatMap((n) => {
      const parsed = prNode.safeParse(n);
      return parsed.success ? [parsed.data] : [];
    }),
  ),
});

const dashboardData = z.object({
  viewer: z.object({ login: z.string(), avatarUrl: z.string() }),
  rateLimit: z.object({ remaining: z.number(), resetAt: z.string() }),
  requested: searchResult,
  reviewed: searchResult,
  mine: searchResult,
});

export type DashboardData = z.infer<typeof dashboardData>;

const viewerData = z.object({ viewer: z.object({ login: z.string() }) });

// Sizes are tuned to stay well under GitHub's 500k node limit per query.
const prFragment = `  fragment Pr on PullRequest {
    id
    number
    title
    url
    isDraft
    createdAt
    updatedAt
    additions
    deletions
    headRefOid
    mergeable
    mergeStateStatus
    reviewDecision
    author {
      login
      avatarUrl
    }
    repository {
      nameWithOwner
    }
    commits(last: 40) {
      totalCount
      nodes {
        commit {
          oid
          committedDate
          statusCheckRollup {
            state
          }
        }
      }
    }
    reviewRequests(first: 20) {
      nodes {
        requestedReviewer {
          __typename
          ... on User {
            login
          }
          ... on Team {
            name
          }
        }
      }
    }
    latestOpinionatedReviews(first: 20) {
      nodes {
        state
        author {
          login
        }
      }
    }
    latestReviews(first: 20) {
      nodes {
        state
        author {
          login
        }
      }
    }
    myReviews: reviews(
      author: $login
      last: 1
      states: [APPROVED, CHANGES_REQUESTED, COMMENTED, DISMISSED]
    ) {
      nodes {
        state
        submittedAt
        commit {
          oid
        }
      }
    }
    reviewThreads(first: 50) {
      totalCount
      nodes {
        id
        isResolved
        isOutdated
        path
        line
        comments(last: 20) {
          totalCount
          nodes {
            id
            url
            body
            createdAt
            author {
              login
            }
          }
        }
      }
    }
  }
`;
const dashboardQuery = /* GraphQL */ `
  query Dashboard($login: String!, $requestedQ: String!, $reviewedQ: String!, $mineQ: String!) {
    viewer {
      login
      avatarUrl
    }
    rateLimit {
      remaining
      resetAt
    }
    requested: search(query: $requestedQ, type: ISSUE, first: 50) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...Pr
      }
    }
    reviewed: search(query: $reviewedQ, type: ISSUE, first: 50) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...Pr
      }
    }
    mine: search(query: $mineQ, type: ISSUE, first: 50) {
      issueCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        ...Pr
      }
    }
  }

  ${prFragment}
`;

let cachedLogin: string | null = null;

const getLogin = async () => {
  if (cachedLogin) return cachedLogin;
  const data = viewerData.parse(await graphql({ query: "query { viewer { login } }" }));
  cachedLogin = data.viewer.login;
  return cachedLogin;
};

const loginPattern = /Logged in to (\S+) account (\S+)/;
const scopesPattern = /Token scopes:\s*(.+)/;

export const clearAuthCache = () => {
  cachedToken = null;
  cachedLogin = null;
};

export const getAuthStatus = async (): Promise<AuthStatus> => {
  try {
    const { stdout, stderr } = await execFileAsync("gh", ["auth", "status"], {
      env: { ...process.env, PATH: pathWithBrew() },
    });
    const output = `${stdout}\n${stderr}`;
    const loginMatch = loginPattern.exec(output);
    const scopesMatch = scopesPattern.exec(output);
    const scopes = scopesMatch?.[1]
      ? scopesMatch[1]
          .split(",")
          .map((s) => s.replace(/['"\s]/g, ""))
          .filter(Boolean)
      : [];
    return {
      kind: "signed-in",
      host: loginMatch?.[1] ?? "github.com",
      login: loginMatch?.[2] ?? (await getLogin()),
      scopes,
    };
  } catch (error) {
    if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") {
      return {
        kind: "missing-cli",
        message: "GitHub CLI (`gh`) was not found. Install it with `brew install gh`.",
      };
    }
    return {
      kind: "signed-out",
      message: "Not signed in to GitHub CLI. Sign in to connect your account.",
    };
  }
};

export const launchGhLogin = async () => {
  clearAuthCache();
  if (process.platform === "darwin") {
    await execFileAsync("osascript", [
      "-e",
      'tell application "Terminal" to do script "gh auth login --web"',
      "-e",
      'tell application "Terminal" to activate',
    ]);
  }
};

export const fetchDashboardData = async () => {
  const login = await getLogin();
  const base = "is:pr is:open archived:false";
  const queries = {
    requested: `${base} review-requested:@me`,
    reviewed: `${base} reviewed-by:@me -author:@me`,
    mine: `${base} author:@me`,
  };
  const data = await graphql({
    query: dashboardQuery,
    variables: {
      login,
      requestedQ: queries.requested,
      reviewedQ: queries.reviewed,
      mineQ: queries.mine,
    },
  });
  const result = dashboardData.parse(data);
  const deadline = Date.now() + 10000;
  for (const name of ["requested", "reviewed", "mine"] as const) {
    const search = result[name];
    const seen = new Set<string>();
    while (
      search.pageInfo?.hasNextPage &&
      search.pageInfo.endCursor &&
      seen.size < 19 &&
      Date.now() < deadline &&
      result.rateLimit.remaining > 100
    ) {
      const cursor = search.pageInfo.endCursor;
      if (seen.has(cursor)) break;
      seen.add(cursor);
      try {
        const next = await graphql({
          signal: AbortSignal.timeout(Math.max(1, deadline - Date.now())),
          query: `query More($login:String!, $q:String!, $cursor:String!){
          rateLimit {remaining resetAt}
          page:search(query:$q,type:ISSUE,first:50,after:$cursor){
            issueCount pageInfo {hasNextPage endCursor} nodes {...Pr}
          }
        } ${prFragment}`,
          variables: { login, q: queries[name], cursor },
        });
        const { page, rateLimit } = z
          .object({ page: searchResult, rateLimit: dashboardData.shape.rateLimit })
          .parse(next);
        result.rateLimit = rateLimit;
        search.nodes.push(...page.nodes);
        search.pageInfo = page.pageInfo;
      } catch (e) {
        if (e instanceof GitHubAuthError) throw e;
        break;
      }
    }
  }
  return result;
};

export async function fetchHistory(query: string) {
  const terms = query.slice(0, 120).replace(/[^\p{L}\p{N} ._-]/gu, " ");
  const result = await graphql({
    query: `query History($q:String!, $reviewed:String!){
 search:search(query:$q,type:ISSUE,first:50){nodes{...Past}}
 reviewed:search(query:$reviewed,type:ISSUE,first:50){nodes{...Past}}
 } fragment Past on PullRequest {title number url repository{nameWithOwner} state updatedAt}`,
    variables: {
      q: `is:pr is:closed involves:@me sort:updated-desc ${terms}`,
      reviewed: `is:pr is:closed reviewed-by:@me sort:updated-desc ${terms}`,
    },
  });
  const list = z.object({
    nodes: z.array(
      prNode
        .pick({ title: true, number: true, url: true, repository: true, updatedAt: true })
        .extend({ state: z.string() }),
    ),
  });
  const { search, reviewed } = z.object({ search: list, reviewed: list }).parse(result);
  const unique = new Map([...search.nodes, ...reviewed.nodes].map((p) => [p.url, p]));
  return [...unique.values()]
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .map((p) => ({ ...p, reviewed: reviewed.nodes.some((r) => r.url === p.url) }));
}
