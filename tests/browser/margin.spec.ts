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
              {
                id: "openai",
                label: "OpenAI API",
                available: true,
                loggedIn: true,
                version: null,
                keySource: "environment",
              },
              {
                id: "anthropic",
                label: "Anthropic API",
                available: true,
                loggedIn: false,
                version: null,
                keySource: null,
              },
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
  await row.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Mute", exact: true }).click();
  await expect(page.locator("#muted article")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("#muted article")).toHaveCount(1);
  data = {
    ...data,
    items: [
      { ...item, pr: { ...item.pr, updatedAt: "2026-12-01T12:05:00Z" } },
      dashboard.items[1]!,
    ],
  };
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(page.locator("#muted article")).toHaveCount(0);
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

test("review activity streams before results and stays with its pull request", async ({
  page,
}, info) => {
  await mockDashboard(page);
  await page.evaluate(() => {
    const original = window.fetch;
    window.fetch = (input, init) => {
      if (input !== "/api/ai/review") return original(input, init);
      const stream = new ReadableStream({
        start(controller) {
          const send = (data: unknown) =>
            controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + "\n"));
          send({ stage: "fetching" });
          send({ stage: "context", changedFiles: 3, additions: 34, deletions: 8, local: true });
          send({ stage: "reviewing" });
          window.addEventListener("review-event", (event) => send((event as CustomEvent).detail));
        },
      });
      return Promise.resolve(
        new Response(stream, { headers: { "Content-Type": "application/x-ndjson" } }),
      );
    };
  });
  const send = (data: unknown) =>
    page.evaluate((detail) => {
      window.dispatchEvent(new CustomEvent("review-event", { detail }));
    }, data);
  const open = (name: string) =>
    page
      .locator("article")
      .filter({ has: page.getByRole("link", { name }) })
      .getByRole("button", { name: /^(AI review|Reviewing…)/ })
      .click();
  await open(firstTitle);
  const dialog = page.getByRole("dialog");
  const snapshot = await page.evaluate(async () => {
    const modulePath = "/tests/browser/reviewAgent.ts";
    const { agent } = await import(modulePath);
    return {
      controls: agent.snapshot(),
      attempt: await agent.act({ steps: [{ ref: "Run AI review", action: "press" }] }),
    };
  });
  expect(snapshot.controls).toContainEqual(expect.objectContaining({ label: "Run AI review" }));
  expect(snapshot.attempt.ok).toBe(false);
  await dialog.getByRole("button", { name: "Run AI review" }).click();
  const activity = dialog.getByRole("region", { name: "Review activity" });
  await expect(activity.getByRole("progressbar", { name: "Reviewing changes" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Reviewing…" })).toBeDisabled();
  await expect(activity.getByText("3 changed files")).toBeVisible();
  await expect(activity.getByText("Local checkout available")).toBeVisible();
  await send({ stage: "tool", action: "search" });
  await send({ stage: "tool", action: "search" });
  await expect(activity.getByText("Search ×2")).toBeVisible();
  await send({ stage: "tool", action: "read", file: "src/booking.ts" });
  await expect(activity.getByText("src/booking.ts")).toBeVisible();
  await expect(activity.getByLabel("Elapsed time")).not.toHaveText("0:00");
  await capture(page, info, "live review");
  await page.keyboard.press("Escape");
  await expect(page.locator("article").getByRole("button", { name: "Reviewing…" })).toBeFocused();
  await open(ownTitle);
  await expect(activity).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Run AI review" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "AI review", exact: true })).toBeFocused();
  await open(firstTitle);
  await expect(activity.getByText("src/booking.ts")).toBeVisible();
  await page.setViewportSize({ width: 390, height: 860 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(activity.locator("[data-slot=progress-indicator]")).toHaveCSS(
    "animation-name",
    "none",
  );
  await capture(page, info, "live review compact");
  await send({ stage: "writing", characters: 483 });
  await expect(activity.getByText("483 characters drafted")).toBeVisible();
  await send(review);
  await expect(activity).toHaveCount(0);
  await expect(dialog.getByText("Preserve centre-local dates")).toBeVisible();
});

test("an interrupted rerun restores the original draft and allows retry", async ({ page }) => {
  await mockDashboard(page);
  await page.getByRole("button", { name: "AI review", exact: true }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Run AI review" }).click();
  await dialog.getByRole("button", { name: "Add to review", exact: true }).first().click();
  page.on("dialog", (confirm) => confirm.accept());
  const rerun = dialog.getByRole("button", { name: "Re-run review" });
  await page.route(
    "**/api/ai/review",
    (route) =>
      route.fulfill({
        contentType: "application/x-ndjson",
        body: '{"stage":"reviewing"}\n',
      }),
    { times: 1 },
  );
  await rerun.click();
  await expect(dialog.getByText(/Lost connection/)).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Submit review to GitHub" })).toBeEnabled();
  await rerun.click();
  await expect(dialog.getByText(/Lost connection/)).toHaveCount(0);
  await expect(dialog.getByText("Preserve centre-local dates")).toBeVisible();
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
  await expect(dialog.getByRole("button", { name: "Comment", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await dialog.getByRole("button", { name: "Request changes", exact: true }).click();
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
  await expect(submit).toHaveCount(0);
  expect(submitted).toMatchObject({
    repo: "example/margin",
    number: 42,
    commitId: "reviewed-commit",
    event: "REQUEST_CHANGES",
    comments: [{ path: "src/booking.ts", line: 27, title: "Preserve centre-local dates" }],
  });
});

test("review providers keep separate models and require their own credentials", async ({
  page,
}, info) => {
  await page.addInitScript(() => {
    if (!localStorage.getItem("pr-monitor:ai-config"))
      localStorage.setItem(
        "pr-monitor:ai-config",
        JSON.stringify({
          provider: "codex",
          skill: { kind: "builtin" },
          model: "local-override",
          reposRoot: "/projects",
        }),
      );
  });
  await mockDashboard(page);
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "AI review" }).click();
  const provider = dialog.getByLabel("Review provider");
  const model = dialog.getByLabel(/Model override/);
  await expect(model).toHaveValue("local-override");
  await provider.selectOption("openai");
  await expect(model).toHaveValue("");
  await expect(dialog.getByText(/Using OPENAI_API_KEY/)).toBeVisible();
  await expect(dialog.getByLabel("Local repositories folder")).toHaveCount(0);
  await model.fill("api-override");
  await provider.selectOption("codex");
  await expect(model).toHaveValue("local-override");
  await page.reload();
  await page.getByRole("button", { name: "AI review", exact: true }).first().click();
  await dialog.getByText("Review options", { exact: true }).click();
  const choice = dialog.getByRole("combobox", { name: "Provider", exact: true });
  await choice.selectOption("anthropic");
  const run = dialog.getByRole("button", { name: "Run AI review" });
  await expect(run).toBeDisabled();
  await expect(dialog.getByText(/Set up your Anthropic API key/)).toBeVisible();
  await choice.selectOption("openai");
  await expect(run).toBeEnabled();
  await capture(page, info, "direct API review");
  const pending = page.waitForRequest("**/api/ai/review");
  await run.click();
  expect((await pending).postDataJSON()).toMatchObject({
    provider: "openai",
    model: "api-override",
    reposRoot: "",
  });
});

test("desktop API keys can be saved and removed without persisting plaintext in the browser", async ({
  page,
}, info) => {
  await mockDashboard(page);
  await page.evaluate(async () => {
    const modulePath = "/tests/browser/reviewAgent.ts";
    await import(modulePath);
    let saved = false;
    Object.defineProperty(window, "prMonitor", {
      value: {
        onRefresh: () => () => {},
        onOpenSettings: () => () => {},
        setBadge: () => {},
        getAuthStatus: async () => ({
          kind: "signed-in",
          login: "reviewer",
          scopes: [],
          host: "github.com",
        }),
        getAiCapabilities: async () => ({
          providers: [
            { id: "codex", label: "Codex", available: true, loggedIn: true },
            {
              id: "openai",
              label: "OpenAI API",
              available: true,
              loggedIn: saved,
              keySource: saved ? "saved" : null,
            },
            { id: "anthropic", label: "Anthropic API", available: true, loggedIn: false },
          ],
          skills: [],
          defaultReposRoot: "/projects",
        }),
        setReviewKey: async (id: string, key: string | null) => {
          if (id !== "openai" || (key !== null && key !== "fake-test-key"))
            throw new Error("Wrong provider or key");
          saved = key !== null;
        },
      },
    });
  });
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("tab", { name: "AI review" }).click();
  const provider = dialog.getByLabel("Review provider");
  await provider.selectOption("openai");
  const key = dialog.getByLabel("OpenAI API key", { exact: true });
  await expect(key).toHaveAttribute("type", "password");
  await key.fill("fake-test-key");
  await provider.selectOption("anthropic");
  await expect(dialog.getByLabel("Anthropic API key", { exact: true })).toHaveValue("");
  await provider.selectOption("openai");
  await key.fill("fake-test-key");
  const snapshot = await page.evaluate(async () => {
    const modulePath = "/tests/browser/reviewAgent.ts";
    const { agent } = await import(modulePath);
    return {
      controls: agent.snapshot(),
      attempt: await agent.act({ steps: [{ ref: "Save key", action: "press" }] }),
    };
  });
  expect(JSON.stringify(snapshot.controls)).not.toContain("fake-test-key");
  expect(snapshot.controls).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ label: "OpenAI API key" }),
      expect.objectContaining({ label: "Save key" }),
    ]),
  );
  expect(snapshot.attempt.ok).toBe(false);
  await dialog.getByRole("button", { name: "Save key" }).click();
  await expect(dialog.getByText("Key saved and encrypted on this device.")).toBeVisible();
  await expect(key).toHaveValue("");
  await capture(page, info, "desktop key settings");
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain("fake-test-key");
  await dialog.getByRole("button", { name: "Remove key" }).click();
  await expect(dialog.getByText("Margin encrypts your key on this device.")).toBeVisible();
});

test("compact queue, action filters, saved views and appearance survive navigation", async ({
  page,
}, info) => {
  await mockDashboard(page);
  await page.getByLabel("Action", { exact: true }).selectOption("checks-failing");
  await expect(page.getByText(firstTitle)).toHaveCount(0);
  await page.getByRole("button", { name: "Save view" }).click();
  await page.getByLabel("View name").fill("My broken builds");
  await page.getByRole("button", { name: "Save filters" }).click();
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByLabel("Appearance").selectOption("dark");
  await page.keyboard.press("Escape");
  await page.reload();
  await page.getByRole("button", { name: "My broken builds", exact: true }).click();
  await expect(page.locator("article")).toHaveCount(1);
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Show all" }).click();
  await page.setViewportSize({ width: 780, height: 540 });
  await capture(page, info, "compact dark inbox");
  await expect(page.locator(".pr-row").first()).toBeInViewport({ ratio: 1 });
});
test("keyboard, palette and comparison open the expected PR", async ({ page }) => {
  const changed: Item = {
    ...item,
    bucket: "changed",
    pr: { ...item.pr, myReview: { oid: "older", submittedAt: now, state: "COMMENTED" } },
    reasons: [
      { kind: "new-commits", since: { kind: "exact", newCommits: 2 }, myLastState: "COMMENTED" },
    ],
  };
  await mockDashboard(page, () => ({ ...dashboard, items: [changed, dashboard.items[1]!] }));
  await page.route("**/api/details?*", (route) =>
    route.fulfill({
      json: {
        description: new URL(route.request().url()).searchParams.get("since")
          ? "Incremental diff"
          : "Full diff",
        comments: [],
        checks: [],
        files: [{ filename: "file.ts", patch: "+new", additions: 1, deletions: 0 }],
      },
    }),
  );
  await expect(page.locator(".pr-row")).toHaveCount(2);
  await page.keyboard.press("j");
  await expect(page.locator(".show-details").first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Incremental diff")).toBeVisible();
  await page.getByLabel(/Only changes since/).uncheck();
  await expect(page.getByText("Full diff")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox", { name: "Search commands" });
  await expect(search).toBeVisible();
  await search.fill("dashboard");
  await page.keyboard.press("Enter");
  await expect(page.locator(".show-details").last()).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("/");
  await expect(page.getByRole("searchbox")).toBeFocused();
});
test("CI snoozes survive reload and return the PR unread", async ({ page }) => {
  let data = dashboard;
  await mockDashboard(page, () => data);
  const row = page.locator("article").filter({ hasText: ownTitle });
  await row.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Until checks pass" }).click();
  await expect(row).toHaveCount(0);
  await page.getByText("Undo", { exact: true }).click();
  await row.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Until checks pass" }).click();
  await page.reload();
  await expect(page.getByText(firstTitle)).toBeVisible();
  await expect(row).toHaveCount(0);
  data = {
    ...data,
    fetchedAt: "2026-12-01T12:05:00Z",
    items: [
      item,
      { ...data.items[1]!, reasons: [], pr: { ...data.items[1]!.pr, checks: "SUCCESS" } },
    ],
  };
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await expect(row.getByText("New", { exact: true })).toBeVisible();
  await page.reload();
  await expect(row.getByText("New", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: /Actions for/ }).click();
  await page.getByRole("menuitem", { name: "Mark read" }).click();
  await expect(row.getByText("New", { exact: true })).toHaveCount(0);
});
test("background findings return to the correct draft, keep edits and show a stale warning", async ({
  page,
}) => {
  let data = dashboard;
  await mockDashboard(page, () => data);
  let done = () => {};
  const pending = new Promise<void>((resolve) => {
    done = resolve;
  });
  await page.route("**/api/ai/review", async (route) => {
    await pending;
    await route.fulfill({ json: review });
  });
  const first = page.locator(".pr-row").first();
  await first.getByRole("button", { name: "AI review", exact: true }).click();
  await page.getByRole("button", { name: "Run AI review" }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(first.getByText("Reviewing…")).toBeVisible();
  done();
  await first.getByRole("button", { name: /draft/ }).click();
  await page.getByRole("button", { name: "Edit", exact: true }).first().click();
  await page.getByLabel("Comment body").fill("My edited finding");
  await page.getByRole("button", { name: "Add to review", exact: true }).first().click();
  await page.getByText("Preview GitHub review").click();
  await expect(page.getByText(/My edited finding/).last()).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: /AI review · draft/ }).click();
  await expect(page.getByText("My edited finding", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  data = { ...dashboard, items: [{ ...item, pr: { ...item.pr, headOid: "different" } }] };
  await page.getByRole("button", { name: "Refresh", exact: true }).click();
  await page.getByRole("button", { name: /AI review · draft/ }).click();
  await expect(page.getByText(/New commits arrived/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Submit review to GitHub" })).toBeDisabled();
});

test("history searches and opening a saved repository skill keeps the chosen review scope", async ({
  page,
}) => {
  await mockDashboard(page, () => ({
    ...dashboard,
    items: [
      {
        ...item,
        pr: { ...item.pr, myReview: { state: "APPROVED", submittedAt: now, oid: "prior" } },
      },
    ],
  }));
  await page.route("**/api/history?*", (route) =>
    route.fulfill({
      json: [
        {
          title: "Old work",
          url: reviewUrl,
          number: 41,
          state: "MERGED",
          repository: { nameWithOwner: "example/margin" },
          updatedAt: now,
          reviewed: true,
        },
      ],
    }),
  );
  await page.getByRole("button", { name: "History" }).click();
  await expect(page.getByRole("link", { name: /Old work/ })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "AI review", exact: true }).click();
  await page.getByText("Review options").click();
  const provider = page.getByRole("combobox", { name: "Provider", exact: true });
  await provider.selectOption("openai");
  const since = page.getByLabel("Only changes since my review");
  await since.check();
  await page.getByText("Use for example/margin").click();
  await expect(provider).toHaveValue("openai");
  await expect(since).toBeChecked();
  const pending = page.waitForRequest("**/api/ai/review");
  await page.getByText("Run AI review", { exact: true }).click();
  expect((await pending).postDataJSON()).toMatchObject({ since: "prior", provider: "openai" });
});

test("two tabs cannot post the same draft", async ({ page, context }) => {
  let submissions = 0;
  await mockDashboard(page);
  await page.getByRole("button", { name: "AI review", exact: true }).first().click();
  await page.getByRole("button", { name: "Run AI review" }).click();
  await page.getByRole("button", { name: "Add to review", exact: true }).first().click();
  const second = await context.newPage();
  await mockDashboard(second);
  await second.getByRole("button", { name: /AI review · draft/ }).click();
  const send = (p: Page) => p.getByRole("button", { name: "Submit review to GitHub" }).click();
  await Promise.all(
    [page, second].map((p) =>
      p.route("**/api/review/submit", (route) => {
        submissions++;
        return route.fulfill({ json: { ok: true, reviewUrl } });
      }),
    ),
  );
  await send(page);
  await expect(page.getByText("Review posted to GitHub.")).toBeVisible();
  await send(second);
  await expect(second.getByText(/Could not reserve this draft/)).toBeVisible();
  expect(submissions).toBe(1);
});
