import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearDashboardCache, getDashboard } from "./dashboard.ts";
import { fetchDashboardData, type DashboardData } from "./github.ts";

vi.mock("./github.ts", { spy: true });

const fetchData = vi.mocked(fetchDashboardData);
const data: DashboardData = {
  viewer: { login: "reviewer", avatarUrl: "https://example.com/avatar.png" },
  rateLimit: { remaining: 4000, resetAt: "2026-12-01T13:00:00Z" },
  requested: { issueCount: 52, nodes: [] },
  reviewed: { issueCount: 0, nodes: [] },
  mine: { issueCount: 0, nodes: [] },
};

beforeEach(() => {
  fetchData.mockReset();
  clearDashboardCache();
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-01T12:00:00Z"));
});

afterEach(() => vi.useRealTimers());

describe("dashboard refresh", () => {
  it("coalesces overlapping requests, reports truncated results, and refreshes after expiry", async () => {
    fetchData.mockResolvedValue(data);

    const [first, second] = await Promise.all([getDashboard(false), getDashboard(true)]);
    expect(second).toBe(first);
    expect(first.truncated).toEqual([{ search: "requested", shown: 0, total: 52 }]);

    vi.advanceTimersByTime(14_999);
    expect(await getDashboard(false)).toBe(first);
    expect(fetchData).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1);
    expect(await getDashboard(false)).not.toBe(first);
    expect(fetchData).toHaveBeenCalledTimes(2);
  });

  it("retries after a failed refresh and bypasses a warm cache when forced", async () => {
    fetchData.mockRejectedValueOnce(new Error("GitHub temporarily unavailable"));
    fetchData.mockResolvedValueOnce(data);
    fetchData.mockResolvedValueOnce({ ...data, rateLimit: { ...data.rateLimit, remaining: 3999 } });

    await expect(getDashboard(false)).rejects.toThrow("GitHub temporarily unavailable");
    expect((await getDashboard(false)).rateLimit.remaining).toBe(4000);
    expect((await getDashboard(true)).rateLimit.remaining).toBe(3999);
  });
});
