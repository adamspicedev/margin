import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { AiReviewResult, Dashboard, Item, SubmitReviewRequest } from "../../shared/types.ts";

const now = "2026-12-01T12:00:00Z";
const viewer = { login: "reviewer", avatarUrl: "" };
const firstTitle = "Preserve the booking time zone";
const ownTitle = "Improve dashboard refresh";
const reviewUrl = "https://github.com/example/margin/pull/42#pullrequestreview-123";

const item: Item = {
  bucket: "waiting",
  reasons: [{ kind: "review-requested", teams: [] }],
  alerts: [],
  pr: {
    id: "pr42",
    number: 42,
    title: firstTitle,
    url: "https://github.com/example/margin/pull/42",
    repo: "example/margin",
    author: { login: "contributor", avatarUrl: "" },
    isDraft: false,
    createdAt: now,
    updatedAt: now,
    headOid: "reviewed-commit",
    additions: 34,
    deletions: 8,
    checks: "SUCCESS",
    mergeable: "MERGEABLE",
    reviewers: [],
    unresolvedThreads: 0,
    totalCommits: 1,
    recentCommits: [{ oid: "reviewed-commit", committedAt: now }],
    myReview: null,
  },
};

const dashboard: Dashboard = {
  viewer,
  fetchedAt: now,
  rateLimit: { remaining: 4920, resetAt: now },
  truncated: [],
  items: [
    item,
    {
      ...item,
      bucket: "mine",
      reasons: [{ kind: "checks-failing" }],
      pr: {
        ...item.pr,
        id: "pr43",
        number: 43,
        title: ownTitle,
        author: viewer,
        checks: "FAILURE",
      },
    },
  ],
};

const review: AiReviewResult = {
  ok: true,
  review: {
    summary: "One issue could shift an appointment.",
    recommendedVerdict: "REQUEST_CHANGES",
    provider: "codex",
    skillLabel: "Built-in",
    localRepoPath: null,
    commitId: "reviewed-commit",
    durationMs: 1200,
    comments: [
      {
        id: "finding-1",
        path: "src/booking.ts",
        line: 27,
        side: "RIGHT",
        severity: "warning",
        title: "Preserve centre-local dates",
        body: "Store the selected date without converting it to UTC.",
        diffValid: true,
      },
      {
        id: "finding-2",
        path: "src/booking.ts",
        line: 43,
        side: "RIGHT",
        severity: "nit",
        title: "Rename the test fixture",
        body: "Use a more specific fixture name.",
        diffValid: true,
      },
    ],
  },
};

const capture = async (page: Page, info: TestInfo, name: string) => {
  await expect
    .poll(() =>
      page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    )
    .toBeLessThanOrEqual(1);
  await info.attach(name, {
    body: await page.screenshot({ fullPage: true, animations: "disabled" }),
    contentType: "image/png",
  });
};

const mockDashboard = async (page: Page, getDashboard = () => dashboard, authError = false) => {
  await page.clock.setFixedTime(new Date(now));
  await page.route("https://fonts.googleapis.com/**", (route) => route.abort());
  await page.route("**/api/**", async (route) => {
    switch (new URL(route.request().url()).pathname) {
      case "/api/dashboard":
        if (authError) {
          await route.fulfill({
            status: 401,
            json: { error: { kind: "auth", message: "Sign in to GitHub to continue." } },
          });
        } else {
          await route.fulfill({ json: getDashboard() });
        }
        break;
      case "/api/auth/status":
        await route.fulfill({
          json: { kind: "signed-in", login: viewer.login, host: "github.com", scopes: ["repo"] },
        });
        break;
      case "/api/ai/capabilities":
        await route.fulfill({
          json: {
            providers: [
              { id: "codex", label: "Codex", available: true, loggedIn: true, version: "1.0.0" },
            ],
            skills: [],
            defaultReposRoot: "/projects",
          },
        });
        break;
      case "/api/ai/review":
        await route.fulfill({ json: review });
        break;
      default:
        await route.abort();
    }
  });
  await page.goto("/");
};

for (const width of [1280, 390]) {
  test(`queue fits a ${width}px window and filtering stays usable`, async ({ page }, info) => {
    await page.setViewportSize({ width, height: 900 });
    await mockDashboard(page);
    const first = page.getByRole("link", { name: firstTitle });
    await expect(first).toBeInViewport();
    await expect(page.getByRole("link", { name: ownTitle })).toBeVisible();
    await capture(page, info, "review queue");

    const search = page.getByRole("searchbox", { name: "Filter pull requests" });
    await search.fill("no matches");
    await expect(page.getByRole("heading", { name: "No matching pull requests" })).toBeVisible();
    await expect(first).toHaveCount(0);
    await capture(page, info, "empty search");
    await search.fill("booking");
    await expect(first).toBeVisible();
    await expect(page.getByRole("link", { name: ownTitle })).toHaveCount(0);
  });
}

test("muting survives reload and new activity returns the PR to the queue", async ({ page }) => {
  let data = dashboard;
  await mockDashboard(page, () => data);
  const first = page.getByRole("link", { name: firstTitle });
  const row = page.locator("article").filter({ has: first });
  await expect(first).toBeVisible();
  await row.getByRole("button", { name: "Mute", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Unmute", exact: true })).toBeVisible();

  data = {
    ...data,
    items: [
      { ...item, pr: { ...item.pr, updatedAt: "2026-12-01T12:05:00Z" } },
      dashboard.items[1]!,
    ],
  };
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.getByRole("button", { name: "Unmute", exact: true })).toHaveCount(0);
  await expect(first).toBeVisible();
});

test("settings tabs stay reachable and closing restores focus", async ({ page }, info) => {
  await mockDashboard(page);
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("tab", { name: "AI review" }).click();
  await expect(
    dialog.getByRole("heading", { name: "A reviewer that fits your workflow" }),
  ).toBeVisible();
  await capture(page, info, "AI settings");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(settings).toBeFocused();
});

test("hiding drafts persists and keeps the viewer's own draft visible", async ({ page }) => {
  const drafts: Dashboard = {
    ...dashboard,
    items: dashboard.items.map((entry) => ({ ...entry, pr: { ...entry.pr, isDraft: true } })),
  };
  await mockDashboard(page, () => drafts);
  const settings = page.getByRole("button", { name: "Settings", exact: true });
  await settings.click();
  const toggle = page.getByRole("switch", { name: /Hide others.*drafts/ });
  await expect(toggle).toBeChecked();
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await page.getByRole("button", { name: "Close settings" }).click();

  const ownDraft = page.getByRole("link", { name: ownTitle });
  const incomingDraft = page.getByRole("link", { name: firstTitle });
  await expect(ownDraft).toBeVisible();
  await expect(incomingDraft).toBeVisible();
  await page.reload();
  await expect(ownDraft).toBeVisible();
  await expect(incomingDraft).toBeVisible();

  await settings.click();
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await page.getByRole("button", { name: "Close settings" }).click();
  await expect(ownDraft).toBeVisible();
  await expect(incomingDraft).toHaveCount(0);
  await page.reload();
  await expect(ownDraft).toBeVisible();
  await expect(incomingDraft).toHaveCount(0);
});

test("a GitHub authentication failure offers recovery actions", async ({ page }, info) => {
  await mockDashboard(page, undefined, true);
  await expect(page.getByRole("heading", { name: "Sign in to the GitHub CLI" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeInViewport();
  await expect(page.getByRole("button", { name: "Open Settings" })).toBeInViewport();
  await capture(page, info, "GitHub sign-in recovery");
});

test("only selected findings are sent to GitHub, against the reviewed commit", async ({
  page,
}, info) => {
  await mockDashboard(page);
  let submitted: SubmitReviewRequest | undefined;
  await page.route("**/api/review/submit", async (route) => {
    submitted = route.request().postDataJSON() as SubmitReviewRequest;
    await route.fulfill({ json: { ok: true, reviewUrl } });
  });

  await page
    .locator("article")
    .filter({ has: page.getByRole("link", { name: firstTitle }) })
    .getByRole("button", { name: "AI review", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(
    dialog.getByRole("heading", { name: "A second look at your changes" }),
  ).toBeVisible();
  await dialog.getByRole("button", { name: "Run AI review" }).click();
  await expect(dialog.getByText("Preserve centre-local dates")).toBeVisible();
  await dialog.getByRole("button", { name: "Add to review", exact: true }).first().click();
  const submit = dialog.getByRole("button", { name: "Submit review to GitHub" });
  await expect(submit).toBeInViewport();
  await expect(submit).toBeEnabled();
  await capture(page, info, "staged AI review");
  expect(submitted).toBeUndefined();
  await submit.click();

  await expect(dialog.getByRole("link", { name: /View review on GitHub/ })).toHaveAttribute(
    "href",
    reviewUrl,
  );
  expect(submitted).toMatchObject({
    repo: "example/margin",
    number: 42,
    commitId: "reviewed-commit",
    event: "REQUEST_CHANGES",
    comments: [{ path: "src/booking.ts", line: 27, title: "Preserve centre-local dates" }],
  });
});
