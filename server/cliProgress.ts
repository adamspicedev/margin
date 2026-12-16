import path from "node:path";
import { z } from "zod";
import type { OnReviewProgress, ReviewProgress } from "../shared/reviewProgress.ts";

type ToolAction = Extract<ReviewProgress, { stage: "tool" }>["action"];

const claudeTool = z.object({
  type: z.literal("tool_use"),
  name: z.string(),
  input: z.object({ file_path: z.string().optional(), path: z.string().optional() }).optional(),
});

const cliEvent = z.object({
  type: z.string(),
  subtype: z.string().optional(),
  item: z.object({ type: z.string(), command: z.string().optional() }).optional(),
  message: z.object({ content: z.array(z.unknown()) }).optional(),
});

export interface CliProgress {
  onProgress?: OnReviewProgress;
  localRepoPath: string | null;
  files: ReadonlyMap<string, unknown>;
}

// Only report known actions and filenames already present in the PR. CLI events can
// include commands, local paths, tool output and the entire review prompt.
export const reportCliActivity = (data: unknown, context: CliProgress) => {
  const { onProgress, localRepoPath, files } = context;
  if (!onProgress) return;
  const event = cliEvent.safeParse(data);
  if (!event.success) return;
  const { type, subtype, item, message } = event.data;
  const changedFile = (name: string) => {
    const relative =
      localRepoPath && path.isAbsolute(name)
        ? path.relative(localRepoPath, name)
        : name.replace(/^\.\//, "");
    return files.has(relative) ? relative : undefined;
  };

  if (type === "turn.started" || (type === "system" && subtype === "init")) {
    onProgress({ stage: "reviewing" });
  } else if (type === "item.started" && item) {
    if (item.type === "command_execution") {
      const command = item.command ?? "";
      const action: ToolAction = /\b(rg|grep|find)\b/.test(command)
        ? "search"
        : /\bgit\b/.test(command)
          ? "git"
          : /\b(cat|sed|head|tail|nl|less)\b/.test(command)
            ? "read"
            : "command";
      const file = command
        .split(/[\s'";|]+/)
        .map(changedFile)
        .find(Boolean);
      onProgress({ stage: "tool", action, file });
    } else if (item.type === "mcp_tool_call" || item.type === "web_search") {
      onProgress({ stage: "tool", action: "tool" });
    }
  } else if (type === "assistant" && message) {
    for (const block of message.content) {
      const tool = claudeTool.safeParse(block);
      if (!tool.success) continue;
      const { name, input } = tool.data;
      if (name === "StructuredOutput") {
        onProgress({ stage: "writing", characters: 0 });
        continue;
      }
      const action =
        name === "Read" ? "read" : name === "Grep" || name === "Glob" ? "search" : "tool";
      const file = changedFile(input?.file_path ?? input?.path ?? "");
      onProgress({ stage: "tool", action, file });
    }
  }
};
