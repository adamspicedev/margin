import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { exec } from "node:child_process";
import { Hono } from "hono";
import { stream } from "hono/streaming";
import { reviewStreamType } from "../shared/reviewProgress.ts";
import { z } from "zod";
import { providerIds } from "../shared/providers.ts";
import { getAiCapabilities, runAiReview } from "./ai.ts";
import { clearDashboardCache, getDashboard, toApiError } from "./dashboard.ts";
import { fetchHistory, clearAuthCache, getAuthStatus, launchGhLogin } from "./github.ts";
import { fetchDetails } from "./details.ts";
import { submitPullRequestReview } from "./githubReview.ts";

const port = Number(process.env.PORT ?? 4317);
const isProduction = process.env.NODE_ENV === "production";

const app = new Hono();
app.use("/api/*", async (c, next) => {
  const host = c.req.header("host") ?? "";
  const origin = c.req.header("origin");
  const review = c.req.path === "/api/review/submit" || c.req.path === "/api/ai/review";
  if (
    !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) ||
    (origin && origin !== `http://${host}`) ||
    (review && c.req.header("content-type")?.split(";")[0]?.trim() !== "application/json")
  ) {
    return c.json({ ok: false, error: "Invalid API request origin or content type." }, 403);
  }
  await next();
});
const repoName = z
  .string()
  .regex(/^[a-z0-9-]+\/[\w.-]+$/i)
  .refine((r) => !/^\.+$/.test(r.split("/")[1] ?? ""));

app.get("/api/dashboard", async (c) => {
  try {
    return c.json(await getDashboard(c.req.query("force") === "1"));
  } catch (error) {
    const apiError = toApiError(error);
    console.error(`[dashboard] ${apiError.kind}: ${apiError.message}`);
    return c.json({ error: apiError }, apiError.kind === "auth" ? 401 : 502);
  }
});

app.get("/api/details", async (c) => {
  try {
    return c.json(await fetchDetails(c.req.query()));
  } catch (error) {
    return c.json({ error: toApiError(error).message }, 502);
  }
});
app.get("/api/history", async (c) => c.json(await fetchHistory(c.req.query("q") ?? "")));
app.get("/api/auth/status", async (c) => c.json(await getAuthStatus()));

app.post("/api/auth/login", async (c) => {
  await launchGhLogin();
  clearDashboardCache();
  return c.json({ ok: true });
});

app.post("/api/auth/reset", (c) => {
  clearAuthCache();
  clearDashboardCache();
  return c.json({ ok: true });
});

const aiReviewRequestSchema = z.object({
  since: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  repo: repoName,
  number: z.number().positive().int(),
  provider: z.enum(providerIds),
  model: z.string(),
  skill: z.union([
    z.object({ kind: z.literal("builtin") }),
    z.object({ kind: z.literal("file"), path: z.string(), name: z.string() }),
  ]),
  reposRoot: z.string(),
});

const submitReviewRequestSchema = z.object({
  repo: repoName,
  number: z.number().positive().int(),
  commitId: z.string().regex(/^[a-f0-9]{40}$/),
  event: z.enum(["APPROVE", "REQUEST_CHANGES", "COMMENT"]),
  body: z.string(),
  comments: z.array(
    z.object({
      path: z.string(),
      line: z.number().nullable(),
      side: z.enum(["RIGHT", "LEFT"]),
      title: z.string(),
      body: z.string(),
      diffValid: z.boolean(),
    }),
  ),
});

app.get("/api/ai/capabilities", async (c) => c.json(await getAiCapabilities()));

app.post("/api/ai/review", async (c) => {
  const parsed = aiReviewRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ ok: false, error: "Invalid review request payload." }, 400);
  if (c.req.header("accept") !== reviewStreamType) return c.json(await runAiReview(parsed.data));

  c.header("Content-Type", reviewStreamType);
  c.header("Cache-Control", "no-store");
  return stream(c, async (output) => {
    const result = await runAiReview(parsed.data, undefined, (progress) => {
      if (!output.aborted) void output.writeln(JSON.stringify(progress));
    });
    await output.writeln(JSON.stringify(result));
  });
});

app.post("/api/review/submit", async (c) => {
  const parsed = submitReviewRequestSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ ok: false, error: "Invalid submit review payload." }, 400);
  return c.json(await submitPullRequestReview(parsed.data));
});

if (isProduction) {
  app.use("/*", serveStatic({ root: "./dist" }));
  app.get("*", serveStatic({ path: "./dist/index.html" }));
}

serve({ fetch: app.fetch, port, hostname: "127.0.0.1" }, () => {
  const url = isProduction ? `http://localhost:${port}` : "http://localhost:5173";
  console.log(`Margin running at ${url}`);
  if (isProduction && process.env.NO_OPEN !== "1") exec(`open ${url}`);
});
