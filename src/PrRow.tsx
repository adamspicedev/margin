import { useState } from "react";
import { PrDetails } from "./PrDetails.tsx";
import type { CheckState, Item, Reviewer } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { CommitStrip } from "./CommitStrip.tsx";
import { plural, timeAgo } from "./format.ts";
import { ReasonList } from "./ReasonList.tsx";
import { btnSmQuietClass } from "./ui.ts";

const checkLabel: Record<CheckState, string> = {
  SUCCESS: "Checks passing",
  FAILURE: "Checks failing",
  ERROR: "Checks errored",
  PENDING: "Checks running",
  EXPECTED: "Checks waiting",
  NONE: "No checks",
};

const checkDotColor: Record<CheckState, string> = {
  SUCCESS: "bg-green",
  FAILURE: "bg-red",
  ERROR: "bg-red",
  PENDING: "bg-amber",
  EXPECTED: "bg-amber",
  NONE: "bg-tick",
};

const reviewerLabel: Record<Reviewer["state"], string> = {
  REQUESTED: "requested",
  APPROVED: "approved",
  CHANGES_REQUESTED: "changes requested",
  COMMENTED: "commented",
  DISMISSED: "dismissed",
  PENDING: "pending",
};

const reviewerChipStyle: Record<Reviewer["state"], string> = {
  REQUESTED: "border-dashed border-amber text-amber-ink",
  APPROVED: "border-green text-green",
  CHANGES_REQUESTED: "border-red text-red",
  COMMENTED: "border-rule text-muted",
  DISMISSED: "border-rule text-muted",
  PENDING: "border-rule text-muted",
};

const sizedAvatar = (url: string) => `${url}${url.includes("?") ? "&" : "?"}s=40`;

const ReviewerChip = ({ reviewer }: { reviewer: Reviewer }) => {
  const name = reviewer.kind === "user" ? reviewer.login : `@${reviewer.name}`;
  return (
    <span
      className={`rounded-full border px-[7px] font-mono text-[11px] leading-[19px] ${reviewerChipStyle[reviewer.state]}`}
    >
      {name} · {reviewerLabel[reviewer.state]}
    </span>
  );
};

export const PrRow = (props: {
  item: Item;
  isNew: boolean;
  muted: boolean;
  job?: import("./ReviewDrawer.tsx").ReviewJob;
  hasReviewDraft?: boolean;
  onToggleMute: () => void;
  onOpenReview: (trigger: HTMLButtonElement) => void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const { pr, reasons, bucket } = props.item;
  const hasFailingChecksReason = reasons.some(({ kind }) => kind === "checks-failing");
  const hasReviewHistory = pr.myReview && pr.recentCommits.length > 0;
  return (
    <article
      className={`pr-row pr-row-${bucket} ${props.isNew ? "pr-row-new" : ""} ${props.muted ? "pr-row-muted" : ""}`}
    >
      <div className="pr-state-icon" aria-hidden="true">
        <Icon name={pr.isDraft ? "review" : bucket === "quiet" ? "check" : "review"} size={19} />
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <span className="pr-repository">
            {pr.repo}
            <b className="ml-2 font-normal text-muted">#{pr.number}</b>
          </span>
          {pr.isDraft && (
            <span className="rounded-[4px] border border-rule px-1.5 font-body text-[11px] leading-[18px] font-medium text-muted">
              Draft
            </span>
          )}
          {props.isNew && (
            <span className="rounded-[4px] border border-blue px-1.5 font-body text-[11px] leading-[18px] font-medium text-blue-ink">
              New
            </span>
          )}
        </div>
        <h3 className={`pr-title ${pr.isDraft ? "text-muted" : ""}`}>
          <a
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className="text-inherit no-underline hover:underline hover:decoration-blue hover:underline-offset-[3px]"
          >
            {pr.title}
          </a>
        </h3>
        {reasons.length > 0 && <ReasonList reasons={reasons} />}
      </div>

      <aside className="pr-metadata">
        <div className="pr-author">
          {pr.author && (
            <img
              className="rounded-full"
              src={sizedAvatar(pr.author.avatarUrl)}
              alt=""
              width={20}
              height={20}
            />
          )}
          <span className="author-name">{pr.author?.login ?? "ghost"}</span>
          <span className="pr-updated" title={new Date(pr.updatedAt).toLocaleString()}>
            · {timeAgo(pr.updatedAt)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          {!hasFailingChecksReason && (
            <span className="inline-flex items-center gap-[5px]">
              <span className={`h-2 w-2 rounded-full ${checkDotColor[pr.checks]}`} aria-hidden />
              {checkLabel[pr.checks]}
            </span>
          )}
          <span className="font-mono text-xs">
            <span className="text-green">+{pr.additions}</span>{" "}
            <span className="text-red">−{pr.deletions}</span>
          </span>
          {pr.unresolvedThreads > 0 && (
            <span className="text-muted">{pr.unresolvedThreads} unresolved</span>
          )}
        </div>
        {hasReviewHistory && <CommitStrip pr={pr} />}
        <div className="pr-actions">
          <button
            className="show-details"
            type="button"
            aria-expanded={expanded}
            onClick={() => setExpanded(!expanded)}
          >
            Details
          </button>
          <button
            type="button"
            className={`${btnSmQuietClass} ai-review-button`}
            onClick={(event) => props.onOpenReview(event.currentTarget)}
          >
            <Icon name="sparkle" size={13} />
            {props.job?.running
              ? "Reviewing…"
              : props.job?.error
                ? "Review failed"
                : props.hasReviewDraft
                  ? "AI review · draft"
                  : "AI review"}
          </button>
          <button
            type="button"
            className="mute-button"
            title={props.muted ? "Return to your queue" : "Mute until there is new activity"}
            onClick={props.onToggleMute}
          >
            <Icon name="muted" size={13} />
            {props.muted ? "Unmute" : "Mute"}
          </button>
          {pr.reviewers.length > 0 && (
            <details className="open:basis-full">
              <summary className="w-fit cursor-pointer text-xs text-muted hover:text-ink">
                {plural(pr.reviewers.length, "reviewer")}
              </summary>
              <div className="mt-1 flex flex-wrap gap-1">
                {pr.reviewers.map((reviewer) => (
                  <ReviewerChip
                    key={
                      reviewer.kind === "user" ? `user:${reviewer.login}` : `team:${reviewer.name}`
                    }
                    reviewer={reviewer}
                  />
                ))}
              </div>
            </details>
          )}
        </div>
      </aside>
      {expanded && <PrDetails key={pr.headOid} pr={pr} />}
    </article>
  );
};
