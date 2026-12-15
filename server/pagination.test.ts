import { it, expect, vi, afterEach } from "vitest";
import { clearAuthCache, fetchDashboardData } from "./github.ts";

vi.mock("node:child_process", () => ({
  execFile: (
    _cmd: string,
    _args: string[],
    _opts: unknown,
    cb: (e: null, data: { stdout: string }) => void,
  ) => cb(null, { stdout: "fake-token" }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
  clearAuthCache();
});
const viewer = { login: "me", avatarUrl: "" };
const empty = { issueCount: 0, nodes: [] };
const page = { issueCount: 52, nodes: [], pageInfo: { hasNextPage: true, endCursor: "abc" } };
const mockPages = (remaining: number) => {
  const rateLimit = { remaining, resetAt: "later" };
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ data: { viewer } }))
    .mockResolvedValueOnce(
      Response.json({ data: { viewer, requested: page, mine: empty, reviewed: empty, rateLimit } }),
    );
  vi.stubGlobal("fetch", fetcher);
  return fetcher;
};
it("stops on repeated cursors and uses new rate information", async () => {
  const fetcher = mockPages(300).mockResolvedValueOnce(
    Response.json({ data: { page, rateLimit: { remaining: 284, resetAt: "later" } } }),
  );
  expect((await fetchDashboardData()).rateLimit.remaining).toBe(284);
  expect(fetcher).toHaveBeenCalledTimes(3);
  expect(JSON.parse(fetcher.mock.calls[2]?.[1].body).variables.cursor).toBe("abc");
});
it("keeps partial pages after transport failures", async () => {
  mockPages(350).mockRejectedValueOnce(new Error("timeout"));
  expect((await fetchDashboardData()).requested.issueCount).toBe(52);
});
it("conserves a low rate limit", async () => {
  const fetcher = mockPages(100);
  await fetchDashboardData();
  expect(fetcher).toHaveBeenCalledTimes(2);
});
