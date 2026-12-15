import { Menu, MenuContent, MenuTrigger, MenuItem } from "@ui-sdk/react/menu";
import { useState, useRef } from "react";
import { PrDetails } from "./PrDetails.tsx";
import type { CheckState, Item, Reviewer } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { CommitStrip } from "./CommitStrip.tsx";
import { timeAgo } from "./format.ts";
import { ReasonList } from "./ReasonList.tsx";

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
  action: string;
  isNew: boolean;
  markRead: () => void;
  muted: boolean;
  job?: import("./ReviewDrawer.tsx").ReviewJob;
  hasReviewDraft?: boolean;
  snoozed?: string;
  onSnooze: (when: import("./snooze.ts").When) => void;
  onToggleMute: () => void;
  onOpenReview: (trigger: HTMLButtonElement) => void;
}) => {
  const [expanded, setExpanded] = useState(false);
  const { pr, reasons, bucket } = props.item;
  const trigger = useRef<HTMLButtonElement>(null);
  const [checkout, setCheckoutStatus] = useState("");
  const [opening, setOpening] = useState(false);
  const [copy, setCopy] = useState("");
  const reason =
    reasons.find((r) => r.kind === props.action)?.kind ??
    reasons.find((r) => r.kind !== "new-commits")?.kind ??
    reasons[0]?.kind;
  const label = reason
    ? {
        "review-requested": "Review",
        "re-review-requested": "Review again",
        "new-commits": "Compare",
        "replies-waiting": "Reply",
        "unanswered-comments": "Reply",
        "changes-requested": "Fix feedback",
        "checks-failing": "Fix checks",
        "merge-conflict": "Resolve conflict",
        "ready-to-merge": "Ready to merge",
        "awaiting-reviewers": "Waiting",
        "no-reviewers": "Assign reviewer",
      }[reason]
    : pr.isDraft
      ? "Draft"
      : bucket === "mine"
        ? "Track"
        : "Reviewed";
  const job = props.job;
  const ai = job?.running
    ? "Reviewing…"
    : job?.error
      ? "Review failed"
      : props.hasReviewDraft
        ? "AI review · draft"
        : "AI review";
  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(pr.url);
      setCopy("Link copied");
    } catch {
      setCopy("Copy failed");
    }
    setTimeout(() => setCopy(""), 2000);
  };
  return (
    <article
      data-pr={pr.id}
      className={`pr-row pr-row-${bucket} ${props.isNew ? "pr-row-new" : ""}`}
    >
      <span className="pr-state-icon">
        <Icon name={bucket === "quiet" ? "check" : "review"} size={17} />
      </span>
      <div className="pr-main min-w-0">
        <h3>
          <a onClick={props.markRead} href={pr.url} target="_blank" rel="noreferrer">
            {pr.title}
          </a>
        </h3>
        <div className="pr-meta">
          <span className="font-mono">
            {pr.repo} #{pr.number}
          </span>
          <span>{pr.author?.login ?? "ghost"}</span>
          <time title={new Date(pr.updatedAt).toLocaleString()}>{timeAgo(pr.updatedAt)}</time>
          {pr.isDraft && <b>Draft</b>}
          {props.isNew && <b>New</b>}
          {props.snoozed && (
            <b>
              {props.snoozed === "ci"
                ? "Until checks pass"
                : new Date(Number(props.snoozed)).toLocaleString()}
            </b>
          )}
          {props.muted && <b>Muted</b>}
          {ai !== "AI review" && <b>{ai}</b>}
          {reasons.map((r) =>
            "since" in r && r.since.kind === "exact" && r.since.newCommits > 0 ? (
              <span key={r.kind}>+{r.since.newCommits} commits</span>
            ) : null,
          )}
          {checkout && <span role="status">{checkout}</span>}
          {copy && <span role="status">{copy}</span>}
        </div>
      </div>
      <button
        type="button"
        className="show-details"
        aria-label={label + " · " + pr.title}
        data-action={reason}
        aria-expanded={expanded}
        onClick={() => {
          setExpanded(!expanded);
          props.markRead();
        }}
      >
        <Icon name="arrow" size={14} />
        {label}
      </button>
      <div className="pr-health">
        <span className={`inline-block h-2 w-2 rounded-full mr-1 ${checkDotColor[pr.checks]}`} />
        {checkLabel[pr.checks]}
        <div className="font-mono">
          <span className="text-green">+{pr.additions}</span>{" "}
          <span className="text-red">−{pr.deletions}</span>
        </div>
      </div>
      <button
        ref={trigger}
        type="button"
        className="row-action"
        title={ai}
        aria-label={ai}
        onClick={(e) => props.onOpenReview(e.currentTarget)}
      >
        <Icon name="sparkle" size={16} />
      </button>
      <Menu>
        <MenuTrigger className="row-action" aria-label={"Actions for " + pr.title}>
          •••
        </MenuTrigger>
        <MenuContent align="end" className="row-menu">
          <MenuItem
            value="open"
            onSelect={() => {
              props.markRead();
              window.open(pr.url, "_blank", "noopener,noreferrer");
            }}
          >
            Open on GitHub
          </MenuItem>
          {props.isNew && (
            <MenuItem value="read" onSelect={props.markRead}>
              Mark read
            </MenuItem>
          )}
          {window.prMonitor?.platform === "darwin" &&
            (["Visual Studio Code", "Cursor", "Terminal"] as const).map((target) => (
              <MenuItem
                key={target}
                value={target}
                disabled={opening}
                data-agent-confirm="Download and open a local PR checkout"
                onSelect={() => {
                  setOpening(true);
                  setCheckoutStatus("Preparing checkout…");
                  void window.prMonitor
                    ?.openCheckout({ repo: pr.repo, number: pr.number, head: pr.headOid, target })
                    .then((ok) => setCheckoutStatus(ok ? "Opened in " + target : ""))
                    .catch(() =>
                      setCheckoutStatus(
                        "Could not open checkout. Check the app, GitHub access and PR commit.",
                      ),
                    )
                    .finally(() => setOpening(false));
                }}
              >
                Open in {target}
              </MenuItem>
            ))}
          <MenuItem value="link" onSelect={copyLink}>
            Copy link
          </MenuItem>
          <MenuItem
            value="ai"
            onSelect={() => {
              if (trigger.current) props.onOpenReview(trigger.current);
            }}
          >
            AI review
          </MenuItem>
          {props.snoozed ? (
            <MenuItem value="wake" onSelect={() => props.onSnooze("wake")}>
              Return to queue
            </MenuItem>
          ) : (
            !props.muted && (
              <>
                <MenuItem value="hour" onSelect={() => props.onSnooze("hour")}>
                  Snooze for an hour
                </MenuItem>
                <MenuItem value="tomorrow" onSelect={() => props.onSnooze("tomorrow")}>
                  Tomorrow at 9 am
                </MenuItem>
                {pr.checks !== "SUCCESS" && (
                  <MenuItem value="ci" onSelect={() => props.onSnooze("ci")}>
                    Until checks pass
                  </MenuItem>
                )}
              </>
            )
          )}
          {!props.snoozed && (
            <MenuItem value="mute" onSelect={props.onToggleMute}>
              {props.muted ? "Unmute" : "Mute"}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
      {expanded && (
        <div className="pr-expanded">
          <ReasonList reasons={reasons} />
          <div className="flex flex-wrap gap-2 items-center my-2 text-xs">
            <span>
              {checkLabel[pr.checks]} · {pr.unresolvedThreads} unresolved
            </span>
            {pr.myReview && <CommitStrip pr={pr} />}
            {pr.reviewers.map((r) => (
              <ReviewerChip key={r.kind === "user" ? r.login : "@" + r.name} reviewer={r} />
            ))}
          </div>
          <PrDetails
            compare={reason === "new-commits" || reason === "re-review-requested"}
            key={pr.headOid}
            pr={pr}
          />
        </div>
      )}
    </article>
  );
};
