import {
  isDirectProvider,
  modelsFor,
  providerLabels,
  providerOptions,
  providerOptionLabel,
} from "../shared/providers.ts";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Button } from "@ui-sdk/react/button";
import { useEffect, useState } from "react";
import type {
  AiCapabilities,
  AiProvider,
  AiReviewComment,
  AiReviewConfig,
  AiReviewOutput,
  PullRequest,
  ReviewEvent,
  ReviewSeverity,
  SkillChoice,
} from "../shared/types.ts";
import {
  basenameFromPath,
  executeAiReview,
  pickSkillFile,
  postReviewToGitHub,
} from "./aiClient.ts";
import { buildReviewPayload } from "../shared/reviewPayload.ts";
import { isSkillChoice, useStored } from "./storage.ts";
import { plural } from "./format.ts";
import { Icon } from "./Icon.tsx";
import { recordProgress, ReviewActivity, type ReviewRun } from "./ReviewActivity.tsx";
import { SkillCombobox } from "./SkillCombobox.tsx";
import {
  bannerErrorClass,
  btnPrimaryClass,
  btnSmQuietClass,
  closeBtnClass,
  linkBtnClass,
} from "./ui.ts";

const severityLabel: Record<ReviewSeverity, string> = {
  critical: "Critical",
  warning: "Warning",
  suggestion: "Suggestion",
  nit: "Nit",
};

const severityStyle: Record<ReviewSeverity, string> = {
  critical: "bg-red/14 text-red",
  warning: "bg-amber-soft text-amber-ink",
  suggestion: "bg-blue-soft text-blue-ink",
  nit: "bg-paper text-muted",
};

const verdictLabel: Record<ReviewEvent, string> = {
  COMMENT: "Comment",
  APPROVE: "Approve",
  REQUEST_CHANGES: "Request changes",
};

const verdictBadgeStyle: Record<ReviewEvent, string> = {
  APPROVE: "bg-green/12 text-green",
  REQUEST_CHANGES: "bg-red/12 text-red",
  COMMENT: "bg-blue-soft text-ink",
};

const verdictActiveStyle: Record<ReviewEvent, string> = {
  COMMENT: "bg-paper font-semibold text-ink",
  APPROVE: "bg-green/14 font-semibold text-green",
  REQUEST_CHANGES: "bg-red/14 font-semibold text-red",
};

const sameSkill = (a: SkillChoice, b: SkillChoice) => {
  if (a.kind === "builtin" && b.kind === "builtin") return true;
  if (a.kind === "file" && b.kind === "file") return a.path === b.path;
  return false;
};

export interface DrawerSession {
  revision?: string;
  review: AiReviewOutput;
  stagedIds: string[];
  edits: Record<string, { title: string; body: string }>;
  verdict: ReviewEvent;
  summaryBody: string;
  uncertain?: boolean;
  submittedUrl: string | null;
}

export type ReviewJob =
  | { running: true; run: ReviewRun; error?: never }
  | { running: false; error?: string };
interface ReviewDrawerProps {
  claimSubmission: (id: string) => Promise<boolean>;
  job?: ReviewJob;
  onJob: (pr: PullRequest, job: ReviewJob) => void;
  pr: PullRequest | null;
  trigger: HTMLButtonElement | null;
  viewerLogin: string;
  capabilities: AiCapabilities | null;
  defaultConfig: AiReviewConfig;
  session: DrawerSession | null;
  onUpdateSession: (
    prId: string,
    updater: (prev: DrawerSession | null) => DrawerSession | null,
  ) => void;
  onSaveDefaultSkill: (skill: SkillChoice) => void;
  onClose: () => void;
  onSubmitted: () => void;
}

export const ReviewDrawer = (props: ReviewDrawerProps) => {
  const {
    pr,
    viewerLogin,
    capabilities,
    defaultConfig,
    session,
    onUpdateSession,
    onSaveDefaultSkill,
    onClose,
    onSubmitted,
  } = props;

  const [rules, setRules] = useStored<Record<string, SkillChoice>>(
    "margin:repo-skills",
    {},
    (v): v is Record<string, SkillChoice> =>
      !!v && typeof v === "object" && Object.values(v).every(isSkillChoice),
  );
  const key = viewerLogin + "/" + pr?.repo;
  const rule = rules[key];
  const [copyStatus, setCopyStatus] = useState("");
  const [incremental, setIncremental] = useState(false);
  const [selectedProvider, setProvider] = useState<AiProvider>(defaultConfig.provider);
  const [selectedSkill, setSkill] = useState<SkillChoice>(defaultConfig.skill);
  const [savedDefaultFeedback, setSavedDefaultFeedback] = useState(false);
  const run = props.job?.running ? props.job.run : null;
  const running = Boolean(run);
  const provider = run?.provider ?? selectedProvider;
  const skill = run?.skill ?? selectedSkill;
  const runError = props.job?.error;
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);

  useEffect(() => {
    if (!pr) return;
    setProvider(session?.review.provider ?? defaultConfig.provider);
    setCopyStatus("");
    setIncremental(!!session?.review.since);

    setSavedDefaultFeedback(false);

    setSubmitError(null);
    setEditingId(null);
  }, [pr?.id]);
  useEffect(() => {
    setSkill(rule ?? defaultConfig.skill);
  }, [pr?.id, rule, defaultConfig.skill]);

  if (!pr) return null;

  const providers = capabilities?.providers ?? providerOptions;
  const direct = isDirectProvider(provider);
  const needsKey = direct && providers.find((p) => p.id === provider)?.loggedIn === false;
  const isOwnPr = pr.author?.login === viewerLogin;
  const review = session?.review ?? null;
  const stagedSet = new Set(session?.stagedIds ?? []);
  const edits = session?.edits ?? {};
  const verdict: ReviewEvent = isOwnPr ? "COMMENT" : (session?.verdict ?? "COMMENT");
  const summaryBody = session?.summaryBody ?? "";
  const submittedUrl = session?.submittedUrl ?? null;

  const copyFindings = async (findings: AiReviewComment[]) => {
    const text = findings
      .map((c) => {
        const { title, body } = edits[c.id] ?? c;
        return `**${title}** · ${c.path}${c.line ? ":" + c.line : ""}\n\n${body}`;
      })
      .join("\n\n---\n\n");
    try {
      await navigator.clipboard.writeText(text);
      setCopyStatus("Copied " + plural(findings.length, "finding"));
    } catch {
      setCopyStatus("Clipboard unavailable");
    }
  };
  const isDefaultSkill = sameSkill(skill, defaultConfig.skill);

  const handlePickCustomSkill = async () => {
    const picked = await pickSkillFile();
    if (picked) {
      setSavedDefaultFeedback(false);
      setSkill({ kind: "file", path: picked, name: basenameFromPath(picked) });
    }
  };

  const handleSetDefault = () => {
    onSaveDefaultSkill(skill);
    setSavedDefaultFeedback(true);
    setTimeout(() => setSavedDefaultFeedback(false), 2000);
  };

  const handleRunReview = async () => {
    if (
      session &&
      !submittedUrl &&
      (session.summaryBody ||
        session.stagedIds.length ||
        Object.keys(session.edits).length ||
        session.verdict !== "COMMENT") &&
      !window.confirm("Replace your draft, including edited findings, with a new review?")
    )
      return;
    const since =
      incremental && pr.myReview?.oid && pr.myReview.oid !== pr.headOid
        ? pr.myReview.oid
        : undefined;
    let run: ReviewRun = {
      provider,
      skill,
      since,
      started: performance.now(),
      status: "Preparing review",
      recent: [],
    };
    props.onJob(pr, { running: true, run });

    setSubmitError(null);
    setEditingId(null);
    const res = await executeAiReview(
      {
        since,
        repo: pr.repo,
        number: pr.number,
        provider,
        model: modelsFor(defaultConfig)[provider] ?? "",
        skill,
        reposRoot: direct ? "" : defaultConfig.reposRoot,
      },
      (event) => {
        run = recordProgress(run, event);
        props.onJob(pr, { running: true, run });
      },
    ).catch(() => ({
      ok: false as const,
      error: "Lost connection to the review provider. Try again.",
    }));
    if (!res.ok) {
      props.onJob(pr, { running: false, error: res.error });
      return;
    }
    onUpdateSession(pr.id, () => ({
      review: res.review,
      stagedIds: [],
      edits: {},
      verdict: "COMMENT",
      summaryBody: "",
      submittedUrl: null,
    }));
    props.onJob(pr, { running: false });
  };

  const toggleStaged = (commentId: string) => {
    if (!review) return;
    onUpdateSession(pr.id, (prev) => {
      if (!prev) return prev;
      const exists = prev.stagedIds.includes(commentId);
      const stagedIds = exists
        ? prev.stagedIds.filter((id) => id !== commentId)
        : [...prev.stagedIds, commentId];
      return { ...prev, stagedIds, submittedUrl: null };
    });
  };

  const stageAll = () => {
    if (!review) return;
    onUpdateSession(pr.id, (prev) =>
      prev
        ? {
            ...prev,
            stagedIds: review.comments.map((c) => c.id),
            submittedUrl: null,
          }
        : prev,
    );
  };

  const clearStaged = () => {
    onUpdateSession(pr.id, (prev) =>
      prev ? { ...prev, stagedIds: [], submittedUrl: null } : prev,
    );
  };

  const updateEdit = (comment: AiReviewComment, patch: { title?: string; body?: string }) => {
    onUpdateSession(pr.id, (prev) => {
      if (!prev) return prev;
      const current = prev.edits[comment.id] ?? {
        title: comment.title,
        body: comment.body,
      };
      return {
        ...prev,
        edits: {
          ...prev.edits,
          [comment.id]: {
            title: patch.title ?? current.title,
            body: patch.body ?? current.body,
          },
        },
      };
    });
  };

  const stagedComments = (review?.comments ?? [])
    .filter((c) => stagedSet.has(c.id))
    .map((c) => {
      const edited = edits[c.id];
      return {
        path: c.path,
        line: c.line,
        side: c.side,
        title: edited?.title ?? c.title,
        body: edited?.body ?? c.body,
        diffValid: c.diffValid,
      };
    });

  const request = {
    repo: pr.repo,
    number: pr.number,
    commitId: review?.commitId ?? "",
    event: verdict,
    body: summaryBody,
    comments: stagedComments,
  };
  const preview = buildReviewPayload(request);
  const handleSubmit = async () => {
    if (!canSubmit) return;
    if (
      session?.uncertain &&
      !window.confirm(
        "GitHub may have received your last submission. Have you checked GitHub and confirmed you want to retry?",
      )
    )
      return;

    setSubmitting(true);
    setSubmitError(null);
    if (!(await props.claimSubmission(pr.id))) {
      setSubmitting(false);
      setSubmitError(
        "Could not reserve this draft. Check GitHub and reload Margin before trying again.",
      );
      return;
    }
    const result = await postReviewToGitHub(request).catch(() => ({
      ok: false as const,
      uncertain: true,
      error: "Could not confirm submission. Check GitHub before retrying.",
    }));
    setSubmitting(false);

    if (!result.ok) {
      onUpdateSession(pr.id, (prev) =>
        prev ? { ...prev, uncertain: !!result.uncertain || !!session?.uncertain } : null,
      );
      setSubmitError(result.error);
      return;
    }

    onUpdateSession(pr.id, (prev) =>
      prev ? { ...prev, uncertain: false, submittedUrl: result.reviewUrl } : prev,
    );
    onSubmitted();
  };

  const stagedCount = stagedSet.size;
  const stale = review && review.commitId !== pr.headOid;
  const canSubmit =
    !submittedUrl &&
    !running &&
    !stale &&
    Boolean(review) &&
    !submitting &&
    stagedComments.every((c) => !!c.body.trim() || !!c.title.trim()) &&
    (verdict === "APPROVE" || stagedCount > 0 || summaryBody.trim().length > 0);

  return (
    <Dialog
      key={pr.id}
      defaultOpen
      dismissible={!submitting}
      onOpenChangeComplete={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogBackdrop className="bg-ink/32 backdrop-blur-[3px]" />
      <DialogContent
        className="review-panel inset-y-0 right-0 left-auto m-0 flex h-dvh max-h-none w-full max-w-[740px] flex-col gap-0 overflow-hidden rounded-none border-0 border-l border-rule bg-paper p-0 text-ink shadow-[-16px_0_48px_rgba(23,32,42,0.22)]"
        initialFocus="content"
        finalFocus={() => props.trigger}
      >
        <header className="flex items-start justify-between gap-4 border-b border-rule bg-sheet px-[22px] pt-[42px] pb-3.5">
          <div className="min-w-0">
            <div className="font-mono text-[13px] text-muted">
              {pr.repo}
              <b className="ml-0.5 font-medium text-ink">#{pr.number}</b>
            </div>
            <DialogTitle className="mt-1 mb-0 font-body text-lg leading-[1.3] font-semibold">
              <a
                href={pr.url}
                target="_blank"
                rel="noreferrer"
                className="text-inherit no-underline hover:underline hover:decoration-blue hover:underline-offset-[3px]"
              >
                {pr.title}
              </a>
            </DialogTitle>
          </div>
          <DialogClose
            type="button"
            className={closeBtnClass}
            disabled={submitting}
            aria-label="Close AI review drawer"
          >
            ×
          </DialogClose>
        </header>

        <div className="border-b border-rule bg-sheet px-[22px] py-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <Button
              type="button"
              className={`${btnPrimaryClass} review-trigger`}
              pendingAnnouncement=""
              onClick={handleRunReview}
              data-agent-confirm="Sends the PR to the selected review provider"
              disabled={running || needsKey || submitting}
            >
              {running ? "Reviewing…" : review ? "Re-run review" : "Run AI review"}
            </Button>
            <span className="min-w-0 break-words text-[13px] text-muted">
              {providerLabels[provider]} ·{" "}
              {skill.kind === "builtin" ? "Built-in review" : skill.name}
            </span>
          </div>
          <p className="mt-2 mb-0 text-[13px] text-muted">
            {running
              ? "You can close this drawer and return to the review from your queue."
              : needsKey
                ? `Set up your ${providerLabels[provider]} key in Settings → AI review.`
                : direct
                  ? "Sends PR details, the diff and instructions directly to the provider. API usage is billed separately."
                  : "Choose what to post to GitHub after the review runs."}
          </p>
          <details className="mt-2 text-[13px] text-muted">
            <summary className="w-fit cursor-pointer font-medium text-blue-ink">
              Review options
            </summary>
            <div className="mt-2 flex flex-wrap items-end gap-2.5">
              {pr.myReview?.oid && pr.myReview.oid !== pr.headOid && (
                <label>
                  <input
                    type="checkbox"
                    checked={run ? Boolean(run.since) : incremental}
                    disabled={running}
                    onChange={(e) => setIncremental(e.target.checked)}
                  />{" "}
                  Only changes since my review
                </label>
              )}
              <label className="flex flex-col gap-1 text-xs text-muted">
                <span>Provider</span>
                <select
                  className="rounded-[6px] border border-rule bg-sheet px-2 py-1.5 font-body text-[13px] text-ink"
                  value={provider}
                  onChange={(e) => setProvider(e.target.value as AiProvider)}
                  disabled={running}
                >
                  {providers.map((p) => (
                    <option key={p.id} value={p.id} disabled={!p.available}>
                      {providerOptionLabel(p)}
                    </option>
                  ))}
                </select>
              </label>

              <div className="flex min-w-[180px] flex-1 flex-col gap-1 text-xs text-muted">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="drawer-skill-combobox">Review skill</label>
                  {!isDefaultSkill && (
                    <button type="button" className={linkBtnClass} onClick={handleSetDefault}>
                      Set as default
                    </button>
                  )}
                  {savedDefaultFeedback && (
                    <span className="text-[11px] font-medium text-green">Saved as default</span>
                  )}
                </div>
                <div className="flex flex-wrap gap-2">
                  {rule && (
                    <button
                      className={linkBtnClass}
                      type="button"
                      disabled={running}
                      onClick={() =>
                        setRules((prev) => {
                          const next = { ...prev };
                          delete next[key];
                          return next;
                        })
                      }
                    >
                      Clear {pr.repo} override
                    </button>
                  )}
                  {(!rule || !sameSkill(rule, skill)) && (
                    <button
                      className={linkBtnClass}
                      type="button"
                      disabled={running}
                      onClick={() => setRules((prev) => ({ ...prev, [key]: skill }))}
                    >
                      Use for {pr.repo}
                    </button>
                  )}
                </div>
                <SkillCombobox
                  id="drawer-skill-combobox"
                  value={skill}
                  skills={capabilities?.skills ?? []}
                  disabled={running}
                  onChange={(next) => {
                    setSavedDefaultFeedback(false);
                    setSkill(next);
                  }}
                  onPickCustomFile={window.prMonitor ? handlePickCustomSkill : undefined}
                />
              </div>
            </div>
          </details>
        </div>

        <div
          inert={submitting}
          className="flex flex-1 flex-col gap-3.5 overflow-y-auto px-[22px] pt-[18px] pb-6"
        >
          {session && !running && (
            <button
              disabled={submitting}
              type="button"
              className={linkBtnClass}
              onClick={() => {
                if (window.confirm("Remove this local review and its edits?"))
                  onUpdateSession(pr.id, () => null);
              }}
            >
              Discard local review
            </button>
          )}
          {submittedUrl && !running && (
            <p className="text-muted">
              Submitted · {verdictLabel[verdict]} · {plural(stagedCount, "comment")} on{" "}
              {review?.commitId.slice(0, 7)}
            </p>
          )}
          {copyStatus && <span role="status">{copyStatus}</span>}
          {runError && <p className={bannerErrorClass}>{runError}</p>}

          {!running && !review && !runError && (
            <div className="review-empty-state">
              <span className="empty-icon">
                <Icon name="sparkle" size={26} />
              </span>
              <h2>A second look at your changes</h2>
              <p>
                Run an AI review to check this pull request. Findings will appear here for you to
                edit and add to your review.
              </p>
              <ol>
                <li>
                  <span>1</span>Run your chosen reviewer
                </li>
                <li>
                  <span>2</span>Choose the comments to keep
                </li>
                <li>
                  <span>3</span>Submit your review to GitHub
                </li>
              </ol>
              <small>Nothing is posted until you submit.</small>
            </div>
          )}

          {run && <ReviewActivity run={run} />}

          {!running && review && !submittedUrl && (
            <>
              <div className="flex flex-wrap gap-1.5">
                <span className="rounded-full border border-rule bg-sheet px-[9px] py-0.5 font-mono text-xs text-muted">
                  {providerLabels[review.provider]} · {review.skillLabel}
                  {review.since && " · Since " + review.since.slice(0, 7)}
                </span>
                <span
                  className={`rounded-full border bg-sheet px-[9px] py-0.5 font-mono text-xs ${review.localRepoPath ? "border-green text-green" : "border-rule text-muted"}`}
                  title={
                    review.localRepoPath ??
                    (isDirectProvider(review.provider)
                      ? "API reviews use the PR diff without local checkout access"
                      : "No local checkout matched under your repositories folder")
                  }
                >
                  {review.localRepoPath ? "Local repo context" : "GitHub diff only"}
                </span>
                <span className="rounded-full border border-rule bg-sheet px-[9px] py-0.5 font-mono text-xs text-muted">
                  {(review.durationMs / 1000).toFixed(1)}s
                </span>
              </div>

              {review.coverage && (
                <details className="text-xs text-muted">
                  <summary className="cursor-pointer">
                    Diff sent · {review.coverage.included.length} files included ·{" "}
                    {review.coverage.omitted.length + review.coverage.unloaded} omitted
                  </summary>
                  <p className="break-all">{review.coverage.included.join(", ")}</p>
                  {review.coverage.omitted.length > 0 && (
                    <p className="text-amber-ink break-all">
                      Omitted · {review.coverage.omitted.join(", ")}
                    </p>
                  )}
                  {review.coverage.unloaded > 0 && (
                    <p>{review.coverage.unloaded} files exceeded the download limit.</p>
                  )}
                </details>
              )}
              <section className="rounded-lg border border-rule bg-sheet px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <span
                    className={`rounded-full px-[9px] py-0.5 font-body text-xs font-semibold ${verdictBadgeStyle[review.recommendedVerdict]}`}
                  >
                    AI suggests: {verdictLabel[review.recommendedVerdict]}
                  </span>
                  <div className="flex gap-3">
                    {review.comments.length > 0 && (
                      <>
                        <button
                          type="button"
                          className={linkBtnClass}
                          onClick={() => copyFindings(review.comments)}
                        >
                          Copy all
                        </button>
                        <button type="button" className={linkBtnClass} onClick={stageAll}>
                          Add all ({review.comments.length})
                        </button>
                        {stagedCount > 0 && (
                          <button type="button" className={linkBtnClass} onClick={clearStaged}>
                            Clear staged
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
                <p className="mt-2.5 mb-0 text-sm whitespace-pre-wrap">{review.summary}</p>
              </section>

              {review.comments.length === 0 ? (
                <p className="m-0 rounded-lg border border-dashed border-rule px-4 py-3.5 text-sm text-muted">
                  No issues flagged by the AI reviewer.
                </p>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {review.comments.map((comment) => {
                    const isStaged = stagedSet.has(comment.id);
                    const isEditing = editingId === comment.id;
                    const edited = edits[comment.id];
                    const title = edited?.title ?? comment.title;
                    const body = edited?.body ?? comment.body;
                    const loc = comment.line ? `${comment.path}:${comment.line}` : comment.path;
                    const stageBtnClass = isStaged
                      ? "cursor-pointer rounded-[6px] border border-green bg-green/12 px-[9px] py-[3px] font-body text-xs font-medium text-green transition-colors hover:bg-green hover:text-sheet"
                      : btnSmQuietClass;

                    return (
                      <article
                        key={comment.id}
                        className={`rounded-r-lg rounded-l-[4px] border border-rule border-l-4 bg-sheet px-4 py-3.5 ${
                          isStaged
                            ? "border-l-green shadow-[0_0_0_1px_rgba(44,125,82,0.25)]"
                            : "border-l-rule"
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-2">
                            <span
                              className={`rounded-[4px] px-[7px] py-px font-display text-[11px] leading-[18px] font-semibold tracking-[0.04em] uppercase ${severityStyle[comment.severity]}`}
                            >
                              {severityLabel[comment.severity]}
                            </span>
                            <code className="font-mono text-xs break-all text-muted" title={loc}>
                              {loc}
                            </code>
                            {!comment.diffValid && (
                              <span
                                className="rounded-[4px] border border-rule px-1.5 font-body text-[11px] leading-[18px] font-medium text-muted"
                                title="Line is outside the PR diff hunk, so GitHub requires posting it in the review summary body"
                              >
                                Posts in summary
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2.5">
                            <button
                              type="button"
                              className={linkBtnClass}
                              onClick={() => copyFindings([comment])}
                            >
                              Copy
                            </button>
                            <button
                              type="button"
                              className={linkBtnClass}
                              onClick={() => setEditingId(isEditing ? null : comment.id)}
                            >
                              {isEditing ? "Done editing" : "Edit"}
                            </button>
                            <button
                              type="button"
                              className={stageBtnClass}
                              onClick={() => toggleStaged(comment.id)}
                            >
                              {isStaged ? "Added to review ✓" : "Add to review"}
                            </button>
                          </div>
                        </div>

                        {comment.snippet && (
                          <details className="my-2 text-xs">
                            <summary className="cursor-pointer text-blue-ink">Show code</summary>
                            <pre className="diff-preview">{comment.snippet}</pre>
                          </details>
                        )}
                        {isEditing ? (
                          <div className="mt-2.5 flex flex-col gap-2">
                            <input
                              type="text"
                              className="w-full rounded-[6px] border border-rule bg-paper px-2.5 py-[7px] font-body text-sm leading-[1.45] text-ink"
                              value={title}
                              onChange={(e) => updateEdit(comment, { title: e.target.value })}
                              aria-label="Comment title"
                            />
                            <textarea
                              rows={4}
                              className="w-full resize-y rounded-[6px] border border-rule bg-paper px-2.5 py-[7px] font-body text-sm leading-[1.45] text-ink"
                              value={body}
                              onChange={(e) => updateEdit(comment, { body: e.target.value })}
                              aria-label="Comment body"
                            />
                          </div>
                        ) : (
                          <>
                            <h4 className="mt-2 mb-1 font-body text-[15px] leading-[1.35] font-semibold">
                              {title}
                            </h4>
                            <p className="m-0 text-sm whitespace-pre-wrap text-ink">{body}</p>
                          </>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </div>

        {review && !running && (
          <footer className="flex flex-col gap-2.5 border-t border-rule bg-sheet px-[22px] pt-3.5 pb-[18px]">
            {submittedUrl && (
              <div className="flex items-center justify-between gap-3 rounded-[4px] border-l-[3px] border-green bg-green/12 px-3 py-2 text-[13px] text-green">
                <span>Review posted to GitHub.</span>
                <a
                  href={submittedUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-inherit"
                >
                  View review on GitHub ↗
                </a>
              </div>
            )}
            {!submittedUrl && (
              <fieldset disabled={submitting} className="flex min-w-0 flex-col gap-2 border-0 p-0">
                {stale && (
                  <p className={bannerErrorClass}>
                    New commits arrived. Re-run the review before submitting.
                  </p>
                )}
                <details className="text-xs">
                  <summary className="cursor-pointer font-semibold text-blue-ink">
                    Preview GitHub review
                  </summary>
                  <div className="max-h-[24dvh] overflow-auto p-2 whitespace-pre-wrap break-words">
                    <strong>
                      {verdictLabel[verdict]} · {preview.commit_id.slice(0, 7)}
                    </strong>
                    <p>{preview.body}</p>
                    {preview.comments.map((c, i) => (
                      <p key={session?.stagedIds[i] ?? c.path}>
                        <strong>
                          {c.path}:{c.line} ({c.side})
                        </strong>
                        {"\n"}
                        {c.body}
                      </p>
                    ))}
                  </div>
                </details>
                {session?.uncertain && !submitting && (
                  <p className={bannerErrorClass}>
                    Previous post unconfirmed. Check GitHub before retrying.
                  </p>
                )}
                {submitError && <p className={bannerErrorClass}>{submitError}</p>}

                <div>
                  <div className="mb-1 flex items-center justify-between text-xs text-muted">
                    <label htmlFor="review-summary-input">Review summary (optional)</label>
                    <button
                      type="button"
                      className={linkBtnClass}
                      onClick={() =>
                        onUpdateSession(pr.id, (prev) =>
                          prev ? { ...prev, summaryBody: review.summary } : prev,
                        )
                      }
                    >
                      Use AI summary
                    </button>
                  </div>
                  <textarea
                    id="review-summary-input"
                    rows={2}
                    className="w-full resize-y rounded-[6px] border border-rule bg-paper px-2.5 py-[7px] font-body text-sm leading-[1.45] text-ink"
                    placeholder="Add an overall review note for the author…"
                    value={summaryBody}
                    onChange={(e) =>
                      onUpdateSession(pr.id, (prev) =>
                        prev
                          ? {
                              ...prev,
                              summaryBody: e.target.value,
                              submittedUrl: null,
                            }
                          : prev,
                      )
                    }
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <div
                    className="inline-flex overflow-hidden rounded-[6px] border border-rule"
                    role="group"
                    aria-label="Review verdict"
                  >
                    {(["COMMENT", "APPROVE", "REQUEST_CHANGES"] as const).map((option) => {
                      const disabled = isOwnPr && option !== "COMMENT";
                      const active = verdict === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          className={`cursor-pointer border-0 border-r border-rule px-2.5 py-1.5 font-body text-[13px] last:border-r-0 focus-visible:-outline-offset-2 aria-pressed:underline aria-pressed:underline-offset-4 disabled:cursor-default disabled:opacity-40 ${
                            active ? verdictActiveStyle[option] : "bg-sheet font-medium text-muted"
                          }`}
                          aria-pressed={active}
                          disabled={disabled || submitting}
                          title={
                            disabled
                              ? "GitHub does not allow approving or requesting changes on your own PR"
                              : undefined
                          }
                          onClick={() =>
                            onUpdateSession(pr.id, (prev) =>
                              prev ? { ...prev, verdict: option, submittedUrl: null } : prev,
                            )
                          }
                        >
                          {verdictLabel[option]}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="font-mono text-xs text-muted">
                      {plural(stagedCount, "comment")} staged
                    </span>
                    <button
                      type="button"
                      className={btnPrimaryClass}
                      data-agent-confirm="Post this review to GitHub"
                      disabled={!canSubmit}
                      onClick={handleSubmit}
                    >
                      {submitting ? "Submitting…" : "Submit review to GitHub"}
                    </button>
                  </div>
                </div>
              </fieldset>
            )}{" "}
          </footer>
        )}
      </DialogContent>
    </Dialog>
  );
};
