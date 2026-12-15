import { useEffect, useState } from "react";
import type { Dashboard } from "../shared/types.ts";
import { isStringRecord, useStored } from "./storage.ts";
export type When = "hour" | "tomorrow" | "ci" | "wake";
export function useSnoozes(dashboard: Dashboard) {
  const [snoozes, set] = useStored<Record<string, string>>(
    "margin:snoozes:" + dashboard.viewer.login,
    {},
    isStringRecord,
  );
  const [last, remember] = useState("");
  useEffect(() => {
    if (!last) return;
    const timer = setTimeout(() => remember(""), 6000);
    return () => clearTimeout(timer);
  }, [last]);
  useEffect(() => {
    const check = () =>
      set((prev) => {
        const next = { ...prev };
        let changed = false;
        for (const [id, until] of Object.entries(prev)) {
          if (
            until === "ci"
              ? dashboard.items.some((i) => i.pr.id === id && i.pr.checks === "SUCCESS")
              : Number(until) <= Date.now()
          ) {
            delete next[id];
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    check();
    const timer = setInterval(check, 15000);
    return () => clearInterval(timer);
  }, [dashboard]);
  const snooze = (id: string, when: When) => {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(9, 0, 0, 0);
    remember(when === "wake" ? "" : id);
    set((prev) => {
      const next = { ...prev };
      if (when === "wake") delete next[id];
      else
        next[id] =
          when === "ci"
            ? "ci"
            : String(when === "hour" ? Date.now() + 3600000 : tomorrow.getTime());
      return next;
    });
  };
  return { snoozes, snooze, undo: last ? () => snooze(last, "wake") : null };
}
