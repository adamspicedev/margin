import { useState, useEffect } from "react";
import type { Details, DetailsInput, PullRequest } from "../shared/types.ts";
async function load(input: DetailsInput): Promise<Details> {
  if (window.prMonitor) return window.prMonitor.details(input);
  const params = new URLSearchParams({ ...input, number: String(input.number) });
  const response = await fetch("/api/details?" + params);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}
export function PrDetails({ pr, compare }: { pr: PullRequest; compare: boolean }) {
  const [delta, setDelta] = useState(
    compare && !!pr.myReview?.oid && pr.myReview.oid !== pr.headOid,
  );
  const since = delta && pr.myReview?.oid !== pr.headOid ? pr.myReview?.oid : null;
  const [data, setData] = useState<Details>();
  const [error, setError] = useState("");
  const { repo, number, headOid: head } = pr;
  useEffect(() => {
    let live = true;
    setData(undefined);
    setError("");
    void load({ repo, number, head, ...(since ? { since } : {}) })
      .then((result) => {
        if (live) setData(result);
      })
      .catch((e) => {
        if (live) setError(e.message);
      });
    return () => {
      live = false;
    };
  }, [repo, number, head, since, pr.updatedAt, pr.checks]);
  return (
    <div className="pr-inspector">
      {pr.myReview?.oid && pr.myReview.oid !== head && (
        <label>
          <input type="checkbox" checked={delta} onChange={(e) => setDelta(e.target.checked)} />{" "}
          Only changes since my review · {pr.myReview.oid.slice(0, 7)}
        </label>
      )}
      {!data ? (
        <p role="status">
          {error || "Loading pull request…"}
          {error && since && (
            <button className="ui-button" onClick={() => setDelta(false)}>
              Show full diff
            </button>
          )}
        </p>
      ) : (
        <>
          {data.incomplete && (
            <p className="text-amber-ink">
              Partial results. Open the full pull request on GitHub for more.
            </p>
          )}
          <p className="whitespace-pre-wrap">{data.description || "No description."}</p>
          <details>
            <summary>Conversation ({data.comments.length})</summary>
            {data.comments.map((c) => (
              <p key={c.url} className="whitespace-pre-wrap">
                <a href={c.url} rel="noreferrer" target="_blank">
                  {c.login} {c.path}
                </a>{" "}
                · {c.body}
              </p>
            ))}
          </details>
          <details>
            <summary>Checks ({data.checks.length})</summary>
            {data.checks.map((c) => (
              <p key={c.name + c.url}>
                <a
                  href={c.url?.startsWith("https://") ? c.url : undefined}
                  rel="noreferrer"
                  target="_blank"
                >
                  {c.name}
                </a>{" "}
                · {c.state}
              </p>
            ))}
          </details>
          <div className="file-heading">Changed files ({data.files.length})</div>
          {data.files.map((f) => (
            <details key={f.filename}>
              <summary>
                {f.filename} <span className="text-green">+{f.additions}</span>{" "}
                <span className="text-red">−{f.deletions}</span>
              </summary>
              <pre>{f.patch || "GitHub omitted this patch."}</pre>
            </details>
          ))}
        </>
      )}
    </div>
  );
}
