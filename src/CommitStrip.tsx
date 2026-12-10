import type { PullRequest } from "../shared/types.ts";

const maxTicks = 24;

// One tick per recent commit. Ticks after the commit you last reviewed are
// inked in, with a caret marking where you stopped reading.
export const CommitStrip = ({ pr }: { pr: PullRequest }) => {
  const commits = pr.recentCommits.slice(-maxTicks);
  const reviewedOid = pr.myReview?.oid ?? null;
  const reviewedIndex = reviewedOid ? commits.findIndex((c) => c.oid === reviewedOid) : -1;
  const reviewedAt = pr.myReview ? Date.parse(pr.myReview.submittedAt) : null;
  const hidden = pr.totalCommits - commits.length;

  const isNew = (index: number, committedAt: string) => {
    if (!pr.myReview) return false;
    if (reviewedIndex >= 0) return index > reviewedIndex;
    return reviewedAt !== null && Date.parse(committedAt) > reviewedAt;
  };

  const newCount = commits.filter((c, i) => isNew(i, c.committedAt)).length;
  const label = pr.myReview
    ? `${pr.totalCommits} commits, ${newCount} since your last review`
    : `${pr.totalCommits} commits`;

  return (
    <div
      className="flex h-[22px] items-start gap-[3px]"
      role="img"
      aria-label={label}
      title={label}
    >
      {hidden > 0 && (
        <span className="mr-[3px] font-mono text-[11px] leading-[14px] text-muted">+{hidden}</span>
      )}
      {commits.map((c, i) => {
        const tickNew = isNew(i, c.committedAt);
        const tickClass = tickNew
          ? "bg-blue"
          : pr.myReview
            ? "bg-tick"
            : "bg-transparent shadow-[inset_0_0_0_1.5px_var(--color-tick)]";
        return (
          <span key={c.oid} className="relative flex">
            <span className={`h-[14px] w-[5px] rounded-[1.5px] ${tickClass}`} />
            {i === reviewedIndex && i < commits.length - 1 && (
              <span
                className="absolute top-[15px] left-[4px] h-0 w-0 border-r-[3.5px] border-b-[6px] border-l-[3.5px] border-r-transparent border-b-blue border-l-transparent"
                aria-hidden
              />
            )}
          </span>
        );
      })}
    </div>
  );
};
