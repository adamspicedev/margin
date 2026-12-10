import type { ApiError, Dashboard } from "../shared/types.ts";
import { buildItems } from "./classify.ts";
import { fetchDashboardData, GitHubApiError, GitHubAuthError } from "./github.ts";

// Several open tabs or a focus-refresh burst should not each spend rate limit.
const cacheMs = 15_000;
let cache: { at: number; dashboard: Dashboard } | null = null;
let inFlight: Promise<Dashboard> | null = null;

const loadDashboard = async (): Promise<Dashboard> => {
  const data = await fetchDashboardData();
  const searches = ["requested", "reviewed", "mine"] as const;
  return {
    viewer: data.viewer,
    fetchedAt: new Date().toISOString(),
    rateLimit: data.rateLimit,
    truncated: searches.flatMap((search) => {
      const { issueCount, nodes } = data[search];
      return issueCount > nodes.length ? [{ search, shown: nodes.length, total: issueCount }] : [];
    }),
    items: buildItems(data),
  };
};

export const clearDashboardCache = () => {
  cache = null;
  inFlight = null;
};

export const getDashboard = async (force: boolean) => {
  if (!force && cache && Date.now() - cache.at < cacheMs) return cache.dashboard;
  inFlight ??= loadDashboard().finally(() => {
    inFlight = null;
  });
  const dashboard = await inFlight;
  cache = { at: Date.now(), dashboard };
  return dashboard;
};

export const toApiError = (error: unknown): ApiError => {
  if (error instanceof GitHubAuthError) return { kind: "auth", message: error.message };
  if (error instanceof GitHubApiError) return { kind: "github", message: error.message };
  return { kind: "unknown", message: error instanceof Error ? error.message : String(error) };
};
