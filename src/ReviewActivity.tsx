import { Progress, ProgressIndicator, ProgressLabel, ProgressTrack } from "@ui-sdk/react/progress";
import { useEffect, useState } from "react";
import { isDirectProvider, providerLabels } from "../shared/providers.ts";
import type { ReviewProgress } from "../shared/reviewProgress.ts";
import type { AiProvider, SkillChoice } from "../shared/types.ts";
import { plural } from "./format.ts";
import { Icon, type IconName } from "./Icon.tsx";

interface Activity {
  id: number;
  at: number;
  icon: IconName;
  label: string;
  file?: string;
  count: number;
}

export interface ReviewRun {
  provider: AiProvider;
  skill: SkillChoice;
  since?: string;
  started: number;
  status: string;
  context?: Extract<ReviewProgress, { stage: "context" }>;
  characters?: number;
  recent: Activity[];
}

const tools = {
  read: { icon: "file", label: "Read file" },
  search: { icon: "search", label: "Search" },
  git: { icon: "review", label: "Git command" },
  command: { icon: "terminal", label: "Shell command" },
  tool: { icon: "settings", label: "Tool call" },
} as const;

export const recordProgress = (run: ReviewRun, event: ReviewProgress): ReviewRun => {
  const provider = providerLabels[run.provider];
  const add = (status: string, icon: IconName, label: string, file?: string): ReviewRun => {
    const latest = run.recent[0];
    const id = (latest?.id ?? 0) + 1;
    const repeat = latest?.label === label && latest.file === file;
    const count = repeat ? latest.count + 1 : 1;
    const at = performance.now() - run.started;
    return {
      ...run,
      status,
      characters: undefined,
      recent: [{ id, at, icon, label, file, count }, ...run.recent.slice(repeat ? 1 : 0)].slice(
        0,
        6,
      ),
    };
  };
  switch (event.stage) {
    case "fetching":
      return { ...run, status: "Fetching pull request from GitHub" };
    case "context": {
      const status = isDirectProvider(run.provider)
        ? `Sending changes to ${provider}`
        : `Starting ${provider}`;
      return { ...add(status, "review", "Loaded GitHub diff"), context: event };
    }
    case "retrying":
      return add("Retrying Codex", "changed", "Retrying without the configured model");
    case "reviewing":
      return add("Reviewing changes", "sparkle", `${provider} started reviewing`);
    case "tool": {
      const { icon, label } = tools[event.action];
      return add("Reviewing changes", icon, label, event.file);
    }
    case "writing":
      return { ...run, status: "Writing review", characters: event.characters };
    case "checking":
      return { ...run, status: "Checking findings against the diff", characters: undefined };
  }
};

const duration = (ms: number) => {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

const Elapsed = ({ started }: { started: number }) => {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return (
    <span className="font-mono text-[13px] text-muted" aria-label="Elapsed time">
      {duration(now - started)}
    </span>
  );
};

export const ReviewActivity = ({ run }: { run: ReviewRun }) => {
  const { context, recent } = run;
  return (
    <section
      className="rounded-[10px] border border-rule bg-sheet px-5 py-[18px]"
      aria-label="Review activity"
    >
      <Progress value={null} className="min-w-0 items-center gap-x-3 gap-y-3">
        <ProgressLabel
          className="flex items-center gap-2 text-[15px] font-semibold"
          aria-live="polite"
        >
          <Icon name="sparkle" size={19} className="shrink-0 text-blue-ink" />
          {run.status}
        </ProgressLabel>
        <Elapsed started={run.started} />
        <ProgressTrack className="h-1 bg-blue-soft">
          <ProgressIndicator className="review-sweep" />
        </ProgressTrack>
      </Progress>
      {context && (
        <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-muted">
          {run.since && <span>Reviewing changes since {run.since.slice(0, 7)}</span>}
          <span>
            {run.since && "Full PR · "}
            {plural(context.changedFiles, "changed file")}
          </span>
          <span className="font-mono text-xs">
            <span className="text-green">+{context.additions}</span>{" "}
            <span className="text-red">−{context.deletions}</span>
          </span>
          <span>{context.local ? "Local checkout available" : "GitHub diff only"}</span>
          {Boolean(run.characters) && (
            <span className="font-mono text-xs">
              {run.characters?.toLocaleString()} characters drafted
            </span>
          )}
        </div>
      )}
      {recent.length > 0 && (
        <div className="mt-4 border-t border-rule pt-4">
          <h2 className="eyebrow mb-3">Recent activity</h2>
          <ol
            className="flex flex-col gap-2.5 text-[13px] text-muted"
            aria-live="polite"
            aria-relevant="additions"
          >
            {recent.map(({ id, icon, label, file, at, count }) => (
              <li key={id} className="flex items-start gap-2.5 first:text-ink">
                <Icon name={icon} size={16} className="mt-0.5 shrink-0" />
                <span className="min-w-0 flex-1">
                  {label}
                  {count > 1 && ` ×${count}`}
                  {file && (
                    <code className="ml-2 font-mono text-xs break-all text-blue-ink">{file}</code>
                  )}
                </span>
                <span className="font-mono text-xs leading-5 text-muted">{duration(at)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
    </section>
  );
};
