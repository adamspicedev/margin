import { z } from "zod";
import type {
  SubmitReviewComment,
  SubmitReviewRequest,
  SubmitReviewResult,
} from "../shared/types.ts";
import { clearDashboardCache } from "./dashboard.ts";
import { parseUnifiedPatch, type ParsedPatch } from "./diff.ts";
import { clearAuthCache, getToken } from "./github.ts";

const maxDiffChars = 120_000;

const lockfilePattern =
  /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|Gemfile\.lock|poetry\.lock|composer\.lock)$/;

const prDetailSchema = z.object({
  title: z.string(),
  body: z.string().nullable(),
  html_url: z.string(),
  additions: z.number(),
  deletions: z.number(),
  changed_files: z.number(),
  head: z.object({ sha: z.string(), ref: z.string() }),
  base: z.object({ ref: z.string() }),
});

const prFileSchema = z.object({
  filename: z.string(),
  status: z.string(),
  additions: z.number(),
  deletions: z.number(),
  patch: z.string().optional(),
});

const prFilesSchema = z.array(prFileSchema);

export interface FetchedPrForReview {
  repo: string;
  number: number;
  title: string;
  description: string;
  url: string;
  commitId: string;
  headRef: string;
  baseRef: string;
  additions: number;
  deletions: number;
  changedFiles: number;
  patchesByPath: Map<string, ParsedPatch>;
  annotatedDiff: string;
  included: Map<string, ParsedPatch>;
  omitted: string[];
  unloaded: number;
}

export const githubRest = async (args: {
  path: string;
  method?: "GET" | "POST";
  body?: unknown;
  retried?: boolean;
}): Promise<Response> => {
  const token = await getToken();
  const res = await fetch(`https://api.github.com${args.path}`, {
    method: args.method ?? "GET",
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "margin-pr-monitor",
      ...(args.body !== undefined ? { "Content-Type": "application/json" } : {}),
    },
    ...(args.body !== undefined ? { body: JSON.stringify(args.body) } : {}),
  });

  if (res.status === 401 && !args.retried) {
    clearAuthCache();
    return githubRest({ ...args, retried: true });
  }
  return res;
};

const readErrorText = async (res: Response) => {
  const text = await res.text();
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed === "object" && parsed !== null) {
      const msg = "message" in parsed && typeof parsed.message === "string" ? parsed.message : "";
      const errs =
        "errors" in parsed && Array.isArray(parsed.errors)
          ? parsed.errors
              .map((e) =>
                typeof e === "object" &&
                e !== null &&
                "message" in e &&
                typeof e.message === "string"
                  ? e.message
                  : typeof e === "string"
                    ? e
                    : "",
              )
              .filter(Boolean)
          : [];
      const joined = [msg, ...errs].filter(Boolean).join(" — ");
      if (joined) return joined;
    }
  } catch {
    // fall back to plain text
  }
  return text || `${res.status} ${res.statusText}`;
};

export const fetchPrForReview = async (args: {
  since?: string;
  repo: string;
  number: number;
}): Promise<FetchedPrForReview> => {
  const { repo, number } = args;
  const prRes = await githubRest({ path: `/repos/${repo}/pulls/${number}` });
  if (!prRes.ok)
    throw new Error(`GitHub failed to load PR ${repo}#${number}: ${await readErrorText(prRes)}`);
  const pr = prDetailSchema.parse(await prRes.json());

  const files: z.infer<typeof prFileSchema>[] = [];
  for (let page = 1; page <= 2; page += 1) {
    const filesRes = await githubRest({
      path: `/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`,
    });
    if (!filesRes.ok)
      throw new Error(`GitHub failed to load PR files: ${await readErrorText(filesRes)}`);
    const batch = prFilesSchema.parse(await filesRes.json());
    files.push(...batch);
    if (batch.length < 100) break;
  }

  const selected = args.since ? await compareFiles(repo, args.since, pr.head.sha) : files;
  if (args.since && (!selected.length || selected.length >= 300))
    throw new Error("Comparison empty or truncated. Use a full review.");
  const patchesByPath = new Map<string, ParsedPatch>();
  const sections: string[] = [];
  const included = new Map<string, ParsedPatch>();
  const omitted: string[] = [];
  let charCount = 0;
  let truncatedCount = 0;

  // Review code files before lockfiles so huge lockfiles don't crowd out real changes.
  const ordered = [...selected].sort(
    (a, b) => Number(lockfilePattern.test(a.filename)) - Number(lockfilePattern.test(b.filename)),
  );

  for (const file of ordered) {
    const header = `=== ${file.filename} (${file.status}, +${file.additions}/-${file.deletions}) ===`;
    if (!file.patch) {
      omitted.push(file.filename);
      sections.push(`${header}\n[binary or diff omitted by GitHub]`);
      continue;
    }
    const parsed = parseUnifiedPatch(file.patch);
    if (!args.since) patchesByPath.set(file.filename, parsed);
    const block = `${header}\n${parsed.annotated}`;
    if (charCount + block.length > maxDiffChars) {
      omitted.push(file.filename);
      truncatedCount += 1;
      continue;
    }
    included.set(file.filename, parsed);
    sections.push(block);
    charCount += block.length;
  }

  if (args.since) {
    for (const file of files)
      if (file.patch) patchesByPath.set(file.filename, parseUnifiedPatch(file.patch));
    sections.unshift(
      "Incremental review. Only report issues introduced by changes since " + args.since + ".",
    );
  }
  if (!included.size)
    throw new Error("No code patches fit this review. Check omitted or binary files on GitHub.");
  if (truncatedCount > 0) {
    sections.push(
      `[Diff truncated: ${truncatedCount} additional file(s) omitted to stay within prompt budget.]`,
    );
  }

  return {
    repo,
    number,
    title: pr.title,
    description: pr.body ?? "",
    url: pr.html_url,
    commitId: pr.head.sha,
    headRef: pr.head.ref,
    baseRef: pr.base.ref,
    additions: pr.additions,
    deletions: pr.deletions,
    changedFiles: pr.changed_files,
    patchesByPath,
    included,
    omitted,
    unloaded: args.since ? 0 : Math.max(0, pr.changed_files - files.length),
    annotatedDiff: sections.join("\n\n"),
  };
};

const formatCommentBody = (comment: SubmitReviewComment) => {
  const title = comment.title.trim();
  const body = comment.body.trim();
  if (!title) return body;
  if (body.toLowerCase().startsWith(title.toLowerCase())) return body;
  return `**${title}**\n\n${body}`;
};

export interface BuiltReviewPayload {
  commit_id: string;
  event: SubmitReviewRequest["event"];
  body: string;
  comments: { path: string; line: number; side: "RIGHT" | "LEFT"; body: string }[];
}

export const buildReviewPayload = (req: SubmitReviewRequest): BuiltReviewPayload => {
  const inline: BuiltReviewPayload["comments"] = [];
  const bodyNotes: string[] = [];

  for (const comment of req.comments) {
    if (comment.diffValid && comment.line !== null && comment.line > 0) {
      inline.push({
        path: comment.path,
        line: comment.line,
        side: comment.side,
        body: formatCommentBody(comment),
      });
    } else {
      const loc =
        comment.line !== null && comment.line > 0
          ? `${comment.path}:${comment.line}`
          : comment.path;
      const heading = comment.title.trim() ? ` — **${comment.title.trim()}**` : "";
      bodyNotes.push(`- **\`${loc}\`**${heading}\n  ${comment.body.trim().replace(/\n/g, "\n  ")}`);
    }
  }

  const trimmedBody = req.body.trim();
  const finalBody =
    bodyNotes.length > 0
      ? [trimmedBody, `### Additional notes\n\n${bodyNotes.join("\n\n")}`]
          .filter(Boolean)
          .join("\n\n")
      : trimmedBody;

  return {
    commit_id: req.commitId,
    event: req.event,
    body: finalBody,
    comments: inline,
  };
};

const reviewResponseSchema = z.object({ html_url: z.string() });

export const submitPullRequestReview = async (
  req: SubmitReviewRequest,
): Promise<SubmitReviewResult> => {
  const payload = buildReviewPayload(req);
  if (payload.event === "COMMENT" && !payload.body && payload.comments.length === 0) {
    return {
      ok: false,
      error: "Add at least one comment or a summary before submitting a Comment review.",
    };
  }

  try {
    const current = await githubRest({ path: `/repos/${req.repo}/pulls/${req.number}` });
    if (!current.ok) throw new Error("Cannot verify the latest PR commit. Refresh and try again.");
    const { head, state } = z
      .object({ head: z.object({ sha: z.string() }), state: z.string() })
      .parse(await current.json());
    if (state !== "open" || head.sha !== req.commitId)
      throw new Error("This PR changed or closed. Refresh and review the latest commit.");
    const res = await githubRest({
      path: `/repos/${req.repo}/pulls/${req.number}/reviews`,
      method: "POST",
      body: payload,
    });
    if (!res.ok) {
      return {
        ok: false,
        error: `GitHub rejected the review (${res.status}): ${await readErrorText(res)}`,
      };
    }
    const parsed = reviewResponseSchema.parse(await res.json());
    clearDashboardCache();
    return { ok: true, reviewUrl: parsed.html_url };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

export async function compareFiles(repo: string, base: string, head: string) {
  if (![base, head].every((v) => /^[0-9a-f]{40}$/.test(v)))
    throw new Error("Invalid comparison commit.");
  const response = await githubRest({ path: `/repos/${repo}/compare/${base}...${head}` });
  if (!response.ok) throw new Error("Comparison unavailable. Use the full PR diff.");
  const data = z.object({ status: z.string(), files: prFilesSchema }).parse(await response.json());
  if (data.status !== "ahead")
    throw new Error("No direct changes from that commit. Use the full PR diff after a rebase.");
  return data.files;
}
