import {
  responseLines,
  reviewStreamType,
  type OnReviewProgress,
  type ReviewProgress,
} from "../shared/reviewProgress.ts";
import type {
  AiCapabilities,
  AiReviewRequest,
  AiReviewResult,
  SubmitReviewRequest,
  SubmitReviewResult,
} from "../shared/types.ts";

export const fetchAiCapabilities = async (): Promise<AiCapabilities> => {
  if (window.prMonitor) return window.prMonitor.getAiCapabilities();
  const res = await fetch("/api/ai/capabilities");
  if (!res.ok) throw new Error(`Server returned ${res.status}`);
  return (await res.json()) as AiCapabilities;
};

export const executeAiReview = async (
  req: AiReviewRequest,
  onProgress: OnReviewProgress,
): Promise<AiReviewResult> => {
  if (window.prMonitor) return window.prMonitor.runAiReview(req, onProgress);
  const res = await fetch("/api/ai/review", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: reviewStreamType },
    body: JSON.stringify(req),
  });
  if (!res.headers.get("content-type")?.startsWith(reviewStreamType)) {
    return (await res.json()) as AiReviewResult;
  }
  for await (const line of responseLines(res)) {
    if (!line) continue;
    const event = JSON.parse(line) as ReviewProgress | AiReviewResult;
    if ("ok" in event) return event;
    onProgress(event);
  }
  throw new Error("Review connection closed before the result arrived.");
};

export const postReviewToGitHub = async (req: SubmitReviewRequest): Promise<SubmitReviewResult> => {
  if (window.prMonitor) return window.prMonitor.submitReview(req);
  const res = await fetch("/api/review/submit", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(req),
  });
  return (await res.json()) as SubmitReviewResult;
};

export const pickSkillFile = async () => {
  if (!window.prMonitor) return null;
  return window.prMonitor.pickFile({
    title: "Choose review skill markdown file",
    extensions: ["md", "txt"],
  });
};

export const pickReposDirectory = async () => {
  if (!window.prMonitor) return null;
  return window.prMonitor.pickDirectory({ title: "Choose local repositories folder" });
};

export const basenameFromPath = (filePath: string) => {
  const parts = filePath.split(/[/\\]/).filter(Boolean);
  const last = parts.at(-1) ?? filePath;
  if (last.toLowerCase() === "skill.md" && parts.length >= 2) {
    return parts.at(-2) ?? last;
  }
  return last;
};
