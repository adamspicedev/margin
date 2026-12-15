import type { Reason, SinceReview, ThreadSummary } from "../shared/types.ts";
import { plural, reviewVerb, timeAgo } from "./format.ts";

const describeSince = (since: SinceReview) =>
  since.kind === "exact"
    ? since.newCommits === 0
      ? "no new commits"
      : `${plural(since.newCommits, "new commit")}`
    : since.kind === "unknown"
      ? "reviewed commit unavailable"
      : "branch rewritten";

type Tone = "act" | "info" | "warn" | "good";

const toneClasses: Record<Tone, string> = {
  act: "font-medium text-amber-ink before:bg-amber",
  info: "before:bg-blue",
  warn: "text-red before:bg-red",
  good: "text-green before:bg-green",
};

const Line = ({ tone, children }: { tone: Tone; children: React.ReactNode }) => (
  <li
    className={`relative pl-4 text-sm before:absolute before:top-[0.55em] before:left-[2px] before:h-[7px] before:w-[7px] before:rounded-full before:content-[''] ${toneClasses[tone]}`}
  >
    {children}
  </li>
);

const Threads = ({ threads }: { threads: ThreadSummary[] }) => (
  <ul className="mt-1.5 mb-1 list-none p-0">
    {threads.map((t) => (
      <li key={t.id}>
        <a
          href={t.url}
          target="_blank"
          rel="noreferrer"
          className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5 gap-y-0.5 rounded-[6px] px-2.5 py-1.5 font-normal text-ink no-underline hover:bg-paper"
        >
          <span className="font-semibold">{t.lastAuthor}</span>
          <span className="truncate font-mono text-xs leading-[1.9] text-muted">
            {t.path}
            {t.line !== null && `:${t.line}`}
            {t.isOutdated && " · outdated"}
          </span>
          <span className="text-xs text-muted">{timeAgo(t.lastAt)}</span>
          <span className="col-span-full truncate text-muted">
            {t.lastBody.replace(/\s+/g, " ").slice(0, 160)}
          </span>
        </a>
      </li>
    ))}
  </ul>
);

export const ReasonList = ({ reasons }: { reasons: Reason[] }) => (
  <ul className="m-0 list-none p-0">
    {reasons.map((reason) => {
      switch (reason.kind) {
        case "review-requested":
          return (
            <Line key={reason.kind} tone="act">
              Review this PR{reason.teams.length > 0 && <> via {reason.teams.join(", ")}</>}
            </Line>
          );
        case "re-review-requested":
          return (
            <Line key={reason.kind} tone="act">
              Review again · you {reviewVerb[reason.myLastState]}, then{" "}
              {describeSince(reason.since)}
            </Line>
          );
        case "new-commits":
          return (
            <Line key={reason.kind} tone="info">
              {describeSince(reason.since)} since you {reviewVerb[reason.myLastState]}
            </Line>
          );
        case "replies-waiting":
          return (
            <Line key={reason.kind} tone="act">
              Reply to {plural(reason.threads.length, "thread")}
              <Threads threads={reason.threads} />
            </Line>
          );
        case "unanswered-comments":
          return (
            <Line key={reason.kind} tone="act">
              Answer {plural(reason.threads.length, "unresolved comment")}
              <Threads threads={reason.threads} />
            </Line>
          );
        case "changes-requested":
          return (
            <Line key={reason.kind} tone="warn">
              Address changes requested by {reason.by.join(", ")}
            </Line>
          );
        case "checks-failing":
          return (
            <Line key={reason.kind} tone="warn">
              Fix failing checks
            </Line>
          );
        case "merge-conflict":
          return (
            <Line key={reason.kind} tone="warn">
              Resolve merge conflict with the base branch
            </Line>
          );
        case "ready-to-merge":
          return (
            <Line key={reason.kind} tone="good">
              Approved and ready to merge
            </Line>
          );
        case "awaiting-reviewers":
          return (
            <Line key={reason.kind} tone="info">
              Waiting on {reason.logins.join(", ")}
            </Line>
          );
        case "no-reviewers":
          return (
            <Line key={reason.kind} tone="info">
              No reviewers assigned
            </Line>
          );
        default: {
          const exhaustive: never = reason;
          return exhaustive;
        }
      }
    })}
  </ul>
);
