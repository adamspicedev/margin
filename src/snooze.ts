import { useEffect, useState, useRef } from "react";
import type { Dashboard } from "../shared/types.ts";
import { isStringRecord, useStored } from "./storage.ts";
export type When = "hour" | "tomorrow" | "ci" | "wake";
export function useSnoozes(
  dashboard: Dashboard,
  onWake: (item: Dashboard["items"][number], ci: boolean) => void,
) {
  const reminded = useRef(new Set<string>());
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
    const check = () => {
      const awake = dashboard.items.filter(({ pr }) => {
        const end = snoozes[pr.id];
        return end === "ci" ? pr.checks === "SUCCESS" : Number(end) <= Date.now();
      });
      if (!awake.length) return;
      for (const item of awake)
        if (!reminded.current.has(item.pr.id)) {
          reminded.current.add(item.pr.id);
          onWake(item, snoozes[item.pr.id] === "ci");
        }
      set((prev) => {
        const next = { ...prev };
        for (const { pr } of awake) delete next[pr.id];
        return next;
      });
    };
    check();
    const timer = setInterval(check, 15000);
    return () => clearInterval(timer);
  }, [dashboard, snoozes, onWake]);
  const snooze = (id: string, when: When) => {
    reminded.current.delete(id);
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
