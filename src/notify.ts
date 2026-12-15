import { allows, category, type Rules } from "./alertRules.ts";
import type { Alert, Item } from "../shared/types.ts";
import { isStringArray, readStored, writeStored } from "./storage.ts";

const seenKey = "pr-monitor:seen-alerts";
const maxIndividual = 4;

export const notificationsSupported = () => Boolean(window.prMonitor) || "Notification" in window;

export const notificationsDenied = () =>
  !window.prMonitor && "Notification" in window && Notification.permission === "denied";

export const requestNotificationPermission = async () => {
  if (window.prMonitor) return true;
  if (!("Notification" in window)) return false;
  if (Notification.permission === "granted") return true;
  return (await Notification.requestPermission()) === "granted";
};

export const show = (alert: Pick<Alert, "title" | "body">, url: string | null, tag: string) => {
  if (window.prMonitor) {
    void window.prMonitor.notify?.({ title: alert.title, body: alert.body, url })?.catch(() => {});
    return;
  }
  if (!("Notification" in window) || Notification.permission !== "granted") return;
  let notification: Notification;
  try {
    notification = new Notification(alert.title, { body: alert.body, tag });
  } catch {
    return;
  }
  notification.onclick = () => {
    window.focus();
    if (url) window.open(url, "_blank", "noopener");
    notification.close();
  };
};

export const sendTestNotification = async (): Promise<
  { ok: true } | { ok: false; error: string }
> => {
  if (window.prMonitor) {
    return window.prMonitor.notify({
      title: "Margin",
      body: "Desktop notifications are working.",
      url: null,
    });
  }
  const allowed = await requestNotificationPermission();
  if (!allowed) return { ok: false, error: "Notifications are blocked in your browser settings." };
  show({ title: "Margin", body: "Desktop notifications are working." }, null, "margin-test");
  return { ok: true };
};

// Compares this refresh's alerts with the ones already seen. The very first
// load only records a baseline, so opening the app doesn't fire a burst for
// everything that was already there.
export const diffAndNotify = (args: {
  items: Item[];
  rules?: Rules;
  partial?: boolean;
  viewer?: string;
  enabled: boolean;
  isMuted: (item: Item) => boolean;
}) => {
  const key = args.viewer ? seenKey + ":" + args.viewer : seenKey;
  const current = args.items.flatMap((item) =>
    item.alerts.map((alert) => ({ alert, item, url: item.pr.url, muted: args.isMuted(item) })),
  );
  const stored = readStored<string[] | null>(
    key,
    null,
    (v): v is string[] | null => v === null || isStringArray(v),
  );
  writeStored(key, [
    ...new Set([...(args.partial ? (stored ?? []) : []), ...current.map((c) => c.alert.key)]),
  ]);

  if (stored === null) return [];
  const seen = new Set(stored);
  const fresh = current.filter((c) => !seen.has(c.alert.key) && !c.muted);
  const canShow =
    args.enabled &&
    (Boolean(window.prMonitor) ||
      ("Notification" in window && Notification.permission === "granted"));
  if (canShow) {
    const eligible = fresh.filter(
      (c) => !args.rules || allows(args.rules, c.item.pr.repo, category(c.item, c.alert.key)),
    );
    const byPr = new Map<string, typeof eligible>();
    for (const event of eligible) {
      const events = byPr.get(event.item.pr.id) ?? [];
      events.push(event);
      byPr.set(event.item.pr.id, events);
    }
    const groups = [...byPr.values()];
    for (const group of groups.slice(0, maxIndividual)) {
      const first = group[0]!;
      const { repo, number, id } = first.item.pr;
      show(
        group.length === 1
          ? first.alert
          : {
              title: `${group.length} updates · ${repo}#${number}`,
              body: group.map((c) => c.alert.title.split(" · ")[0]).join(", "),
            },
        first.url,
        id,
      );
    }
    if (groups.length > maxIndividual) {
      show(
        {
          title: `${groups.length - maxIndividual} more updates`,
          body: "Open Margin to see them all.",
        },
        null,
        "margin-overflow",
      );
    }
  }
  return fresh.map((c) => c.alert.key);
};
