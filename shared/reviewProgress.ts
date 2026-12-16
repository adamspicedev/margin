export type ReviewProgress =
  | { stage: "fetching" | "reviewing" | "retrying" | "checking" }
  | { stage: "context"; changedFiles: number; additions: number; deletions: number; local: boolean }
  | { stage: "tool"; action: "read" | "search" | "git" | "command" | "tool"; file?: string }
  | { stage: "writing"; characters: number };

export type OnReviewProgress = (progress: ReviewProgress) => void;

export const reviewStreamType = "application/x-ndjson";

export async function* responseLines(response: Response) {
  if (!response.body) throw new Error("Missing response stream.");
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let pending = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const lines = (pending + value).split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines) yield line.trimEnd();
    }
    if (pending) yield pending.trimEnd();
  } finally {
    await reader.cancel().catch(() => {});
  }
}
