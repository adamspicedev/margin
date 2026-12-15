import type { SubmitReviewComment, SubmitReviewRequest } from "./types.ts";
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
    body:
      finalBody ||
      (inline.length > 0 && req.event !== "APPROVE"
        ? req.event === "REQUEST_CHANGES"
          ? "Please address the inline feedback before merging."
          : "Please see my inline feedback."
        : ""),
    comments: inline,
  };
};
