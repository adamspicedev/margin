import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  AiCapabilities,
  AiReviewConfig,
  Bucket,
  Dashboard,
  Item,
  PullRequest,
  Reason,
} from "../shared/types.ts";
import { fetchAiCapabilities } from "./aiClient.ts";
import { timeAgo } from "./format.ts";
import { Icon, type IconName } from "./Icon.tsx";
import { Palette } from "./Palette.tsx";
import { History } from "./History.tsx";
import { Logo } from "./Logo.tsx";
import { useAlertRules, allows, type Rules } from "./alertRules.ts";
import { diffAndNotify, show } from "./notify.ts";
import { PrRow } from "./PrRow.tsx";
import { ReviewDrawer, type DrawerSession, type ReviewJob } from "./ReviewDrawer.tsx";
import { SettingsModal } from "./SettingsModal.tsx";
import {
  isAiReviewConfig,
  isBoolean,
  isStringArray,
  isNumber,
  isStringRecord,
  readStored,
  useStored,
} from "./storage.ts";
import { bannerWarnClass, btnClass, btnQuietClass } from "./ui.ts";
import { useDrafts } from "./drafts.ts";
import { useSnoozes } from "./snooze.ts";
import { useShortcut } from "@ui-sdk/react/shortcuts";
import { useDashboard } from "./useDashboard.ts";

import { z } from "zod";
type SectionId = Bucket | "muted" | "snoozed";

const sections: {
  id: SectionId;
  title: string;
  shortTitle: string;
  icon: IconName;
  description: string;
}[] = [
  {
    id: "waiting",
    title: "Waiting on you",
    shortTitle: "Waiting on you",
    icon: "inbox",
    description: "Review requests and conversations that need your reply.",
  },
  {
    id: "changed",
    title: "Changed since your review",
    shortTitle: "Since review",
    icon: "changed",
    description: "Pull requests that have moved on since you last reviewed.",
  },
  {
    id: "mine",
    title: "Your pull requests",
    shortTitle: "Your PRs",
    icon: "review",
    description: "Keep track of feedback, checks, and what’s ready to merge.",
  },
  {
    id: "quiet",
    title: "Reviewed, nothing new",
    shortTitle: "Reviewed",
    icon: "check",
    description: "You’re up to date on these pull requests.",
  },
  {
    id: "snoozed",
    title: "Snoozed",
    shortTitle: "Snoozed",
    icon: "bell",
    description: "Returns at your chosen time or after passing checks.",
  },
  {
    id: "muted",
    title: "Muted",
    shortTitle: "Muted",
    icon: "muted",
    description: "These will return to your queue when there’s new activity.",
  },
];

const savedView = z.object({
  name: z.string(),
  query: z.string(),
  repo: z.string(),
  action: z.string(),
  attentionOnly: z.boolean(),
  selectedSection: z.enum(["waiting", "mine", "changed", "quiet", "muted", "snoozed", "all"]),
});
type View = z.infer<typeof savedView>;
const attentionPriority: Partial<Record<Reason["kind"], number>> = {
  "re-review-requested": 5,
  "review-requested": 5,
  "replies-waiting": 4,
  "unanswered-comments": 4,
  "changes-requested": 4,
  "merge-conflict": 3,
  "checks-failing": 3,
  "ready-to-merge": 2,
};

const urgency = (item: Item) =>
  item.reasons.reduce(
    (highest, reason) => Math.max(highest, attentionPriority[reason.kind] ?? 0),
    0,
  );

const byUrgencyThenRecent = (a: Item, b: Item) =>
  urgency(b) - urgency(a) || Date.parse(b.pr.updatedAt) - Date.parse(a.pr.updatedAt);

const matches = (item: Item, query: string) => {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const { pr } = item;
  return [pr.title, pr.repo, `#${pr.number}`, pr.author?.login ?? ""].some((s) =>
    s.toLowerCase().includes(q),
  );
};

interface BoardProps {
  dashboard: Dashboard;
  refreshing: boolean;
  onRefresh: () => void;
  onOpenSettings: (trigger: HTMLButtonElement) => void;
  onOpenReview: (pr: PullRequest, trigger: HTMLButtonElement) => void;
  jobs: Record<string, ReviewJob>;
  reviewSessions: Record<string, DrawerSession>;
  error: string | null;
  hideDrafts: boolean;
  notify: boolean;
  rules: Rules;
  hasTitlebar: boolean;
}

const Board = ({
  dashboard,
  refreshing,
  onRefresh,
  onOpenSettings,
  onOpenReview,
  reviewSessions,
  jobs,
  error,
  hideDrafts,
  notify,
  rules,
  hasTitlebar,
}: BoardProps) => {
  const [repo, setRepo] = useState("");
  const [action, setAction] = useState("");
  const repositories = [...new Set(dashboard.items.map((i) => i.pr.repo))].sort();
  const [query, setQuery] = useState("");
  const [attentionOnly, setAttentionOnly] = useState(false);
  const [selectedSection, setSelectedSection] = useState<SectionId | "all">("all");
  const [views, setViews] = useStored<View[]>(
    "margin:views:" + dashboard.viewer.login,
    [],
    (value): value is View[] => savedView.array().safeParse(value).success,
  );
  const [viewName, setViewName] = useState("");
  const [saving, setSaving] = useState(false);
  const searchInput = useRef<HTMLInputElement>(null);
  // PR id -> updatedAt at the moment it was muted; any later activity unmutes it.
  const [mutes, setMutes] = useStored<Record<string, string>>(
    "pr-monitor:mutes",
    {},
    isStringRecord,
  );

  const [unread, setUnread] = useStored<string[]>(
    "margin:unread:" + dashboard.viewer.login,
    [],
    isStringArray,
  );
  const onWake = useCallback(
    ({ pr }: Item, ci: boolean) => {
      setUnread((prev) => [...new Set([...prev, pr.id])]);
      if (notify && allows(rules, pr.repo, "snooze"))
        show(
          {
            title: (ci ? "Checks passed" : "Snooze ended") + " · " + pr.repo + " #" + pr.number,
            body: pr.title,
          },
          pr.url,
          pr.id,
        );
    },
    [setUnread, notify, rules],
  );
  const { snoozes, snooze, undo } = useSnoozes(dashboard, onWake);
  const freshIds = new Set(unread);
  const markRead = (id: string) => setUnread((ids) => ids.filter((value) => value !== id));
  const lastFetched = useRef<string | null>(null);

  const isMuted = (item: Item) => mutes[item.pr.id] === item.pr.updatedAt;

  useEffect(() => {
    if (lastFetched.current === dashboard.fetchedAt) return;
    lastFetched.current = dashboard.fetchedAt;
    const freshKeys = diffAndNotify({
      items: dashboard.items,
      enabled: notify,
      rules,
      partial: !!dashboard.truncated.length,
      viewer: dashboard.viewer.login,
      isMuted: (item) => isMuted(item) || !!snoozes[item.pr.id],
    });
    const added = dashboard.items
      .filter((item) => item.alerts.some((a) => freshKeys.includes(a.key)))
      .map((i) => i.pr.id);
    if (added.length) setUnread((prev) => [...new Set([...prev, ...added])]);
    // Only a new fetch should trigger notifications, not toggling settings.
  }, [dashboard.fetchedAt]);

  // Keeps "updated 3m ago" labels honest between fetches.
  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(timer);
  }, []);

  const grouped = useMemo(() => {
    const groups: Record<SectionId, Item[]> = {
      waiting: [],
      changed: [],
      mine: [],
      quiet: [],
      muted: [],
      snoozed: [],
    };
    dashboard.items
      .filter((item) => !(hideDrafts && item.pr.isDraft && item.bucket !== "mine"))
      .forEach((item) =>
        groups[snoozes[item.pr.id] ? "snoozed" : isMuted(item) ? "muted" : item.bucket].push(item),
      );
    Object.values(groups).forEach((list) => list.sort(byUrgencyThenRecent));
    return groups;
  }, [dashboard.items, hideDrafts, mutes, snoozes]);

  const isFiltering = Boolean(query.trim() || repo || action);
  const clearFilters = () => {
    setQuery("");
    setRepo("");
    setAction("");
  };
  const visibleSections = sections
    .filter(({ id }) =>
      attentionOnly
        ? id === "mine"
        : selectedSection === "all"
          ? id !== "snoozed"
          : id === selectedSection,
    )
    .map((section) => ({
      ...section,
      items: grouped[section.id].filter(
        (item) =>
          (!attentionOnly || urgency(item) > 0) &&
          matches(item, query) &&
          (!repo || item.pr.repo === repo) &&
          (!action ||
            (action === "small"
              ? item.pr.additions + item.pr.deletions <= 100
              : item.reasons.some((r) => r.kind === action))),
      ),
    }));
  const mineLimit = dashboard.truncated.find(({ search }) => search === "mine");
  const reviewLimits = dashboard.truncated.filter(({ search }) => search !== "mine");
  const matchingCount = visibleSections.reduce((count, section) => count + section.items.length, 0);

  const waitingCount = grouped.waiting.length;
  useEffect(() => {
    document.title = waitingCount ? `(${waitingCount}) Margin` : "Margin";
    window.prMonitor?.setBadge(waitingCount);
  }, [waitingCount]);

  useEffect(() => {
    window.prMonitor?.setTray?.(
      grouped.waiting
        .slice(0, 8)
        .map(({ pr }) => ({ title: `${pr.repo} #${pr.number} · ${pr.title}`, url: pr.url })),
      waitingCount,
    );
  }, [grouped, waitingCount]);
  const toggleMute = (item: Item) =>
    setMutes((current) => {
      const { [item.pr.id]: existing, ...rest } = current;
      return existing === item.pr.updatedAt ? rest : { ...rest, [item.pr.id]: item.pr.updatedAt };
    });

  const move = (step: number) => {
    const rows = [...document.querySelectorAll<HTMLButtonElement>(".pr-list .show-details")];
    const pos = rows.findIndex((el) => el.closest("article")?.contains(document.activeElement));
    const next = rows[Math.max(0, Math.min(rows.length - 1, pos + step))];
    next?.focus({ preventScroll: true });
    next?.closest("article")?.scrollIntoView({ block: "nearest" });
  };
  useShortcut("j", () => move(1), { repeat: true, description: "Next PR" });
  useShortcut("k", () => move(-1), { repeat: true, description: "Previous PR" });
  useShortcut("/", () => searchInput.current?.focus(), { description: "Search pull requests" });
  useShortcut(
    "s",
    () => {
      const id = document.activeElement?.closest<HTMLElement>("article[data-pr]")?.dataset.pr;
      if (id && !snoozes[id] && !isMutedById(id)) {
        move(1);
        snooze(id, "tomorrow");
      }
    },
    { description: "Snooze until tomorrow" },
  );
  const isMutedById = (id: string) => grouped.muted.some((i) => i.pr.id === id);
  const mineAttention = grouped.mine.filter((i) => urgency(i) > 0).length;

  const totalCount =
    Object.values(grouped).reduce((total, items) => total + items.length, 0) -
    grouped.snoozed.length;
  const selectSection = (id: SectionId | "all") => {
    setSelectedSection(id);
    setAttentionOnly(false);
    window.scrollTo({ top: 0 });
  };
  const currentTitle = attentionOnly
    ? "Yours needing attention"
    : selectedSection === "all"
      ? "Overview"
      : sections.find((s) => s.id === selectedSection)!.shortTitle;

  return (
    <div className={`workspace ${hasTitlebar ? "workspace-desktop" : ""}`}>
      <a href="#pull-requests" className="skip-link">
        Skip to pull requests
      </a>
      <aside className="sidebar">
        <div className="sidebar-brand">
          <Logo />
        </div>
        <div className="sidebar-content">
          <nav aria-label="Pull request views" className="queue-nav">
            <button
              type="button"
              className="nav-item"
              aria-current={selectedSection === "all" && !attentionOnly ? "page" : undefined}
              onClick={() => selectSection("all")}
            >
              <Icon name="inbox" />
              <span>Overview</span>
              <span className="nav-count">{totalCount}</span>
            </button>
            <div className="nav-divider" />
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={`nav-item nav-${section.id}`}
                aria-current={selectedSection === section.id && !attentionOnly ? "page" : undefined}
                onClick={() => selectSection(section.id)}
              >
                <Icon name={section.icon} />
                <span>{section.shortTitle}</span>
                <span className="nav-count">{grouped[section.id].length}</span>
              </button>
            ))}
            <button
              className="nav-item"
              type="button"
              aria-current={attentionOnly ? "page" : undefined}
              onClick={() => {
                setAttentionOnly(!attentionOnly);
                window.scrollTo(0, 0);
              }}
            >
              <Icon name="bell" />
              <span>Needs my attention</span>
              <span className="nav-count">{mineAttention}</span>
            </button>
            <History />
            {views.map((view) => (
              <div key={view.name} className="saved-view">
                <button
                  type="button"
                  className="nav-item"
                  onClick={() => {
                    selectSection(view.selectedSection);
                    setAttentionOnly(view.attentionOnly);
                    setQuery(view.query);
                    setAction(view.action);
                    setRepo(view.repo);
                  }}
                >
                  <Icon name="folder" />
                  <span className="truncate">{view.name}</span>
                </button>
                <button
                  type="button"
                  className="row-action"
                  aria-label={"Remove view " + view.name}
                  onClick={() => setViews(views.filter((v) => v.name !== view.name))}
                >
                  <Icon name="close" size={14} />
                </button>
              </div>
            ))}
          </nav>
          {(error || dashboard.rateLimit.remaining <= 100) && (
            <div className="sidebar-note">
              <span className={`connection-dot ${error ? "connection-warning" : ""}`} />
              <div>
                <strong>{error ? "Sync needs attention" : "Connected to GitHub"}</strong>
                <p>{dashboard.rateLimit.remaining.toLocaleString()} API points remaining</p>
              </div>
            </div>
          )}
        </div>
        <div className="sidebar-footer">
          <button
            type="button"
            className="nav-item"
            onClick={(event) => onOpenSettings(event.currentTarget)}
          >
            <Icon name="settings" />
            <span>Settings</span>
            <span className="shortcut" aria-hidden="true">
              {navigator.platform.includes("Mac") ? "⌘" : "Ctrl"},
            </span>
          </button>
          <div className="account">
            <img src={dashboard.viewer.avatarUrl} alt="" width={32} height={32} />
            <div>
              <strong>{dashboard.viewer.login}</strong>
              <span>GitHub account</span>
            </div>
          </div>
        </div>
      </aside>

      <div className="workspace-body">
        <header className="workspace-topbar">
          <h1>
            {currentTitle === "Overview" ? "Review queue" : currentTitle}{" "}
            <small>{matchingCount}</small>
          </h1>
          <div className="sync-controls">
            <Palette
              items={Object.values(grouped).flat()}
              refresh={onRefresh}
              search={() => searchInput.current?.focus()}
              settings={() =>
                document.querySelector<HTMLButtonElement>(".sidebar-footer button")?.click()
              }
              onChoose={(id) => {
                clearFilters();
                selectSection(snoozes[id] ? "snoozed" : "all");
                requestAnimationFrame(() => {
                  const row = document.querySelector<HTMLButtonElement>(
                    `article[data-pr="${CSS.escape(id)}"] .show-details`,
                  );
                  if (row?.getAttribute("aria-expanded") === "false") row.click();
                  row?.focus();
                  row?.closest("article")?.scrollIntoView({ block: "start" });
                });
              }}
            />
            <span className="sync-time" role="status">
              {refreshing ? "Syncing with GitHub…" : `Updated ${timeAgo(dashboard.fetchedAt)}`}
            </span>
            <button
              type="button"
              className={btnQuietClass}
              onClick={onRefresh}
              disabled={refreshing}
            >
              <Icon
                name="changed"
                size={15}
                className={refreshing ? "refresh-spinning" : undefined}
              />
              <span>Refresh</span>
            </button>
          </div>
        </header>

        <div className="board-content">
          <div className="board-toolbar">
            <div className="search-field">
              <Icon name="search" size={17} />
              <input
                ref={searchInput}
                type="search"
                placeholder="Search pull requests…"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Filter pull requests"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    searchInput.current?.focus();
                  }}
                >
                  <Icon name="close" size={15} />
                </button>
              )}
            </div>
            <select
              className="queue-filter"
              aria-label="Repository"
              value={repo}
              onChange={(e) => setRepo(e.target.value)}
            >
              <option value="">All repositories</option>
              {repo && !repositories.includes(repo) && <option>{repo}</option>}
              {repositories.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
            <select
              className="queue-filter"
              aria-label="Action"
              value={action}
              onChange={(e) => setAction(e.target.value)}
            >
              <option value="">All actions</option>
              <option value="review-requested">First review</option>
              <option value="re-review-requested">Review again</option>
              <option value="replies-waiting">Reply</option>
              <option value="new-commits">Compare</option>
              <option value="unanswered-comments">Unanswered</option>
              <option value="changes-requested">Changes requested</option>
              <option value="checks-failing">Fix checks</option>
              <option value="merge-conflict">Conflicts</option>
              <option value="ready-to-merge">Ready to merge</option>
              <option value="small">Small · ≤100 lines</option>
            </select>
            <button
              className="ui-button ui-button-secondary"
              type="button"
              aria-expanded={saving}
              onClick={() => setSaving(!saving)}
            >
              Save view
            </button>
            <div className="toolbar-meta">
              {(selectedSection !== "all" || attentionOnly || isFiltering) && (
                <button
                  type="button"
                  className="clear-filter"
                  onClick={() => {
                    clearFilters();
                    selectSection("all");
                  }}
                >
                  Show all
                  <Icon name="close" size={13} />
                </button>
              )}
            </div>
          </div>

          {saving && (
            <form
              className="flex flex-wrap gap-2 mb-4 items-center"
              onSubmit={(e) => {
                e.preventDefault();
                const name = viewName.trim();
                if (!name || views.some((v) => v.name === name)) return;
                setViews([...views, { name, repo, action, query, selectedSection, attentionOnly }]);
                setViewName("");
                setSaving(false);
              }}
            >
              <input
                className="queue-filter"
                aria-label="View name"
                maxLength={48}
                placeholder="View name"
                value={viewName}
                onChange={(e) => setViewName(e.target.value)}
              />
              <button
                disabled={!viewName.trim() || views.some((v) => v.name === viewName.trim())}
                className="ui-button ui-button-primary"
              >
                Save filters
              </button>
              {views.some((v) => v.name === viewName.trim()) && <span>Choose a unique name</span>}
            </form>
          )}
          {error && (
            <p className={bannerWarnClass}>
              Last refresh failed: {error}. Showing the previous results.
            </p>
          )}
          {!attentionOnly &&
            reviewLimits.map(({ search, shown, total }) => (
              <p key={search} className="mt-2 mb-0 text-sm text-muted">
                Loaded {shown} of {total}{" "}
                {search === "requested"
                  ? "pull requests with review requests"
                  : "previously reviewed pull requests"}
                .
              </p>
            ))}

          {undo && (
            <div role="status" className="undo-bar">
              PR snoozed{" "}
              <button className="ui-button ui-button-small" onClick={undo}>
                Undo
              </button>
            </div>
          )}
          <main id="pull-requests" tabIndex={-1} className="pr-sections">
            {matchingCount === 0 && (
              <div className="empty-state" role="status">
                <span className="empty-icon">
                  <Icon name={isFiltering ? "search" : "check"} size={26} />
                </span>
                <h2>{isFiltering ? "No matching pull requests" : "Nothing here needs you"}</h2>
                <p>
                  {isFiltering
                    ? "Try a different title, repository, PR number, or author."
                    : attentionOnly
                      ? "None of your loaded pull requests need attention."
                      : selectedSection === "muted"
                        ? "Use Mute on a pull request to set it aside until new activity arrives."
                        : "New pull requests will appear here after the next refresh."}
                </p>
                {isFiltering && (
                  <button
                    type="button"
                    className={btnQuietClass}
                    onClick={() => {
                      clearFilters();
                      searchInput.current?.focus();
                    }}
                  >
                    Clear filters
                  </button>
                )}
              </div>
            )}
            {visibleSections.map(({ id, title, items, icon, description }) => {
              if (!items.length) return null;
              return (
                <section key={id} id={id} className={`pr-section section-${id}`}>
                  <header className="section-heading">
                    <div>
                      <span className="section-indicator" />
                      <h2>{attentionOnly ? "Your pull requests needing attention" : title}</h2>
                      <span className="section-count">{items.length}</span>
                    </div>
                    <Icon name={icon} size={16} />
                  </header>
                  {selectedSection !== "all" && !attentionOnly && (
                    <p className="section-description">{description}</p>
                  )}
                  {id === "mine" && mineLimit && (
                    <p className="mt-0 mb-2 text-xs text-muted">
                      Loaded {mineLimit.shown} of {mineLimit.total} of your open pull requests.
                    </p>
                  )}
                  <div className="pr-list">
                    {items.map((item) => (
                      <PrRow
                        key={item.pr.id}
                        item={item}
                        action={action}
                        markRead={() => markRead(item.pr.id)}
                        isNew={freshIds.has(item.pr.id)}
                        snoozed={snoozes[item.pr.id]}
                        onSnooze={(when) => snooze(item.pr.id, when)}
                        muted={isMuted(item)}
                        job={jobs[item.pr.id]}
                        hasReviewDraft={Boolean(
                          reviewSessions[item.pr.id] && !reviewSessions[item.pr.id]?.submittedUrl,
                        )}
                        onToggleMute={() => toggleMute(item)}
                        onOpenReview={(trigger) => {
                          markRead(item.pr.id);
                          onOpenReview(item.pr, trigger);
                        }}
                      />
                    ))}
                  </div>
                </section>
              );
            })}
          </main>
          <footer className="board-footer">
            <span>J / K move · Enter details · S snooze · / search</span>
            <span>Margin</span>
          </footer>
        </div>
      </div>
    </div>
  );
};

const defaultAiConfig: AiReviewConfig = {
  provider: "codex",
  models: {},
  skill: { kind: "builtin" },
  reposRoot: "",
};

const aiConfigKey = "pr-monitor:ai-config";

export const App = () => {
  const [theme, setTheme] = useStored(
    "margin:theme",
    "system",
    (v): v is string => v === "system" || v === "light" || v === "dark",
  );
  useEffect(() => {
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      document.documentElement.dataset.theme =
        theme === "system" ? (media.matches ? "dark" : "light") : theme;
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [theme]);
  const [intervalMs, setIntervalMs] = useStored("pr-monitor:interval", 120_000, isNumber);
  const [hideDrafts, setHideDrafts] = useStored("pr-monitor:hide-drafts", true, isBoolean);
  const [notify, setNotify] = useStored("pr-monitor:notify", Boolean(window.prMonitor), isBoolean);
  const [aiConfig, setAiConfig] = useStored<AiReviewConfig>(
    aiConfigKey,
    defaultAiConfig,
    isAiReviewConfig,
  );
  const [capabilities, setCapabilities] = useState<AiCapabilities | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const settingsTrigger = useRef<HTMLButtonElement | null>(null);
  const [review, setReview] = useState<{
    pr: PullRequest;
    trigger: HTMLButtonElement;
  } | null>(null);
  const { state, refresh } = useDashboard(intervalMs);
  const viewer = state.kind === "ready" ? state.dashboard.viewer.login : "";
  const { claimSubmission, reviewSessions, updateSession, warning, loaded } = useDrafts(viewer);
  const [jobs, setJobs] = useState<Record<string, ReviewJob>>({});
  const activeViewer = useRef(viewer);
  const [rules, setRules] = useAlertRules();
  const alertsEnabled = useRef({ notify, rules });
  useEffect(() => {
    alertsEnabled.current = { notify, rules };
  }, [notify, rules]);
  useEffect(() => {
    activeViewer.current = viewer;
    setReview(null);
    setJobs({});
  }, [viewer]);
  const onJob = (pr: PullRequest, job: ReviewJob) => {
    if (viewer !== activeViewer.current) return;
    setJobs((prev) => ({ ...prev, [pr.id]: job }));
    if (
      !job.running &&
      alertsEnabled.current.notify &&
      allows(alertsEnabled.current.rules, pr.repo, "ai")
    )
      show(
        {
          title: job.error ? "AI review failed" : "AI review ready",
          body: pr.repo + " #" + pr.number + " · " + pr.title,
        },
        null,
        "review-" + pr.id,
      );
  };

  const loadCapabilities = useCallback(async () => {
    try {
      const caps = await fetchAiCapabilities();
      setCapabilities(caps);
      setAiConfig((current) => {
        const hadSaved = readStored<AiReviewConfig | null>(
          aiConfigKey,
          null,
          (v): v is AiReviewConfig | null => v === null || isAiReviewConfig(v),
        );
        const preferred =
          caps.providers.find((p) => p.available && p.loggedIn === true)?.id ??
          caps.providers.find((p) => p.available)?.id ??
          current.provider;
        return {
          ...current,
          provider: hadSaved ? current.provider : preferred,
          reposRoot: current.reposRoot || caps.defaultReposRoot,
        };
      });
    } catch {
      // Capabilities are optional on startup
    }
  }, [setAiConfig]);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  useEffect(() => {
    const openSettings = () => {
      if (!review && !settingsOpen) {
        settingsTrigger.current = null;
        setSettingsOpen(true);
      }
    };
    const offSettings = window.prMonitor?.onOpenSettings(openSettings);
    const offRefresh = window.prMonitor?.onRefresh(() => void refresh());
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ",") {
        event.preventDefault();
        openSettings();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => {
      offSettings?.();
      offRefresh?.();
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [refresh, review, settingsOpen]);

  const openSettingsFromButton = (trigger: HTMLButtonElement) => {
    settingsTrigger.current = trigger;
    setSettingsOpen(true);
  };

  const isMacDesktop = window.prMonitor?.platform === "darwin";

  return (
    <>
      {isMacDesktop && (
        <div
          className="app-drag sticky top-0 z-10 flex h-[38px] items-center justify-center border-b border-ink/8 bg-paper/92 backdrop-blur-md select-none"
          aria-hidden
        >
          <span className="font-body text-[13px] leading-none font-semibold tracking-[0.01em] text-muted">
            Margin
          </span>
        </div>
      )}
      {state.kind === "loading" && (
        <div className="grid min-h-[80vh] place-items-center p-6 text-muted">
          Checking GitHub for pull requests…
        </div>
      )}
      {state.kind === "failed" && (
        <div className="grid min-h-[80vh] place-items-center p-6 text-muted">
          <div className="max-w-[440px]">
            <h1 className="m-0 mb-2 font-display text-[2rem] leading-[1.1] font-bold text-ink">
              {state.error.kind === "auth" ? "Sign in to the GitHub CLI" : "GitHub didn't answer"}
            </h1>
            <p>{state.error.message}</p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-2">
              <button type="button" className={btnClass} onClick={refresh}>
                Try again
              </button>
              <button
                type="button"
                className={btnQuietClass}
                onClick={(event) => openSettingsFromButton(event.currentTarget)}
              >
                Open Settings
              </button>
            </div>
          </div>
        </div>
      )}
      {warning && (
        <p role="alert" className={bannerWarnClass}>
          {warning}
        </p>
      )}
      {state.kind === "ready" && loaded && (
        <Board
          key={viewer}
          dashboard={state.dashboard}
          refreshing={state.refreshing}
          onRefresh={refresh}
          onOpenSettings={openSettingsFromButton}
          onOpenReview={(pr, trigger) => setReview({ pr, trigger })}
          jobs={jobs}
          reviewSessions={reviewSessions}
          error={state.error?.message ?? null}
          hideDrafts={hideDrafts}
          rules={rules}
          notify={notify}
          hasTitlebar={isMacDesktop}
        />
      )}
      <ReviewDrawer
        job={review ? jobs[review.pr.id] : undefined}
        onJob={onJob}
        pr={
          state.kind === "ready"
            ? (state.dashboard.items.find((i) => i.pr.id === review?.pr.id)?.pr ??
              review?.pr ??
              null)
            : null
        }
        trigger={review?.trigger ?? null}
        viewerLogin={state.kind === "ready" ? state.dashboard.viewer.login : ""}
        capabilities={capabilities}
        defaultConfig={aiConfig}
        session={review ? (reviewSessions[review.pr.id] ?? null) : null}
        claimSubmission={claimSubmission}
        onUpdateSession={updateSession}
        onSaveDefaultSkill={(skill) => setAiConfig((c) => ({ ...c, skill }))}
        onClose={() => setReview((current) => (current === review ? null : current))}
        onSubmitted={() => void refresh()}
      />
      <SettingsModal
        alertSettings={{
          rules,
          setRules,
          repositories:
            state.kind === "ready"
              ? [...new Set(state.dashboard.items.map((i) => i.pr.repo))].sort()
              : [],
        }}
        theme={theme}
        onTheme={setTheme}
        rateLimit={state.kind === "ready" ? state.dashboard.rateLimit.remaining : undefined}
        open={settingsOpen}
        trigger={settingsTrigger.current}
        onClose={() => setSettingsOpen(false)}
        notify={notify}
        onChangeNotify={setNotify}
        hideDrafts={hideDrafts}
        onChangeHideDrafts={setHideDrafts}
        intervalMs={intervalMs}
        onChangeIntervalMs={setIntervalMs}
        aiConfig={aiConfig}
        onChangeAiConfig={setAiConfig}
        capabilities={capabilities}
        onRefreshCapabilities={() => void loadCapabilities()}
        onRefresh={refresh}
      />
    </>
  );
};
