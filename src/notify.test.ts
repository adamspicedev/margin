import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Item } from "../shared/types.ts";
import { defaults, allows } from "./alertRules.ts";
import { diffAndNotify } from "./notify.ts";

const notify = vi.fn();
const prUrl = "https://github.com/example/margin/pull/42";
const item = (...keys: string[]): Item => ({
  bucket: "waiting",
  reasons: [],
  alerts: keys.map((key) => ({ key, title: key, body: "Review requested" })),
  pr: {
    id: "pr42",
    number: 42,
    title: "Review a change",
    repo: "example/margin",
    url: prUrl,
    author: null,
    isDraft: false,
    createdAt: "",
    updatedAt: "",
    headOid: "abc",
    additions: 1,
    deletions: 0,
    checks: "SUCCESS",
    mergeable: "MERGEABLE",
    reviewers: [],
    unresolvedThreads: 0,
    totalCommits: 1,
    recentCommits: [],
    myReview: null,
  },
});

beforeEach(() => {
  const values = new Map<string, string>();
  notify.mockReset();
  vi.stubGlobal("window", { prMonitor: { notify } });
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
  });
});

afterEach(() => vi.unstubAllGlobals());

const refresh = (items: Item[], enabled = true, isMuted = (_item: Item) => false) =>
  diffAndNotify({ items, enabled, isMuted });

describe("pull request notifications", () => {
  it("silently seeds the first refresh and alerts only once for activity that follows", () => {
    expect(refresh([item("old")])).toEqual([]);
    expect(notify).not.toHaveBeenCalled();

    expect(refresh([item("old", "new")])).toEqual(["new"]);
    expect(notify).toHaveBeenCalledWith({ title: "new", body: "Review requested", url: prUrl });

    expect(refresh([item("old", "new")])).toEqual([]);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("does not replay activity seen while muted or while notifications were disabled", () => {
    refresh([]);
    const muted = item("muted");
    expect(refresh([muted], true, (candidate) => candidate === muted)).toEqual([]);
    refresh([muted, item("disabled")], false);
    refresh([muted, item("disabled")]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("groups updates to one PR", () => {
    refresh([]);
    refresh([item("one", "two")]);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]?.[0].title).toContain("2 updates");
  });
  it("groups a burst after the first four individual alerts", () => {
    refresh([]);
    refresh(
      ["a", "b", "c", "d", "e", "f"].map((id) => {
        const entry = item(id);
        entry.pr.id = id;
        return entry;
      }),
    );
    expect(notify).toHaveBeenCalledTimes(5);
    expect(notify).toHaveBeenLastCalledWith({
      title: "2 more updates",
      body: "Open Margin to see them all.",
      url: null,
    });
  });
});

it("distinguishes a direct request after a muted team request and avoids partial page replays", () => {
  const check = (items: Item[], partial = false) =>
    diffAndNotify({
      items,
      partial,
      rules: { ...defaults, disabled: ["team"] },
      enabled: true,
      isMuted: () => false,
    });
  check([]);
  check([{ ...item("pr42:requested:team"), teamRequest: true }]);
  expect(notify).not.toHaveBeenCalled();
  check([item("pr42:requested:direct")]);
  check([], true);
  check([item("pr42:requested:direct")]);
  expect(notify).toHaveBeenCalledTimes(1);
});
it("observes overnight quiet hours, days and per-repository overrides", () => {
  const rules = { ...defaults, start: "21:00", end: "08:00", days: [1] };
  const monday = new Date(2026, 11, 7, 12);
  expect(allows(rules, "a/b", "ai", monday)).toBe(true);
  expect(allows({ ...rules, repos: { "a/b": "direct" } }, "a/b", "ai", monday)).toBe(false);
  for (const hour of [0, 7, 21, 23])
    expect(allows(rules, "a/b", "ready", new Date(2026, 11, 7, hour))).toBe(false);
  expect(allows(rules, "a/b", "reply", new Date(2026, 11, 8, 12))).toBe(false);
});
