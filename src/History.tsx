import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogTrigger,
} from "@ui-sdk/react/dialog";
import { useState, useEffect } from "react";
import type { PastPr } from "../shared/types.ts";
import { Icon } from "./Icon.tsx";
import { timeAgo } from "./format.ts";

export function History() {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [items, setItems] = useState<PastPr[] | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setItems(null);
    setError(false);
    const timer = setTimeout(async () => {
      try {
        const data: PastPr[] = window.prMonitor
          ? await window.prMonitor.history(q)
          : await fetch("/api/history?q=" + encodeURIComponent(q)).then((res) => {
              if (!res.ok) throw new Error("History unavailable");
              return res.json();
            });
        if (!Array.isArray(data)) throw new Error("History unavailable");
        if (live) setItems(data);
      } catch {
        if (live) setError(true);
      }
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, q]);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger className="nav-item">
        <Icon name="changed" />
        History
      </DialogTrigger>
      <DialogBackdrop className="bg-black/30" />
      <DialogContent className="history-dialog">
        <div className="flex items-center justify-between">
          <DialogTitle>Closed and merged PRs</DialogTitle>
          <DialogClose aria-label="Close history">×</DialogClose>
        </div>
        <input
          className="settings-input"
          type="search"
          aria-label="Search history"
          placeholder="Search PRs you were involved in…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        <p className="text-muted text-xs" role="status">
          {error
            ? "GitHub could not load your history."
            : !items
              ? "Searching…"
              : items.length
                ? "Recent matches"
                : "No matching pull requests"}
        </p>
        {items?.map((pr) => (
          <a
            key={pr.url}
            href={pr.url}
            target="_blank"
            rel="noreferrer"
            className="block border-t border-rule py-3 text-ink hover:text-blue-ink"
          >
            {pr.title}
            {pr.reviewed ? " · Reviewed" : ""}
            <small className="block text-muted">
              {pr.repository.nameWithOwner} #{pr.number} · {pr.state.toLowerCase()} ·{" "}
              {timeAgo(pr.updatedAt)}
            </small>
          </a>
        ))}
      </DialogContent>
    </Dialog>
  );
}
