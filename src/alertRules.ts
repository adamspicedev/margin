import { z } from "zod";
import type { Item } from "../shared/types.ts";
import { useStored } from "./storage.ts";
export const labels = {
  direct: "Direct review requests",
  team: "Team review requests",
  reply: "Replies and comments",
  changes: "Changes requested",
  checks: "Failing checks",
  conflict: "Merge conflicts",
  ready: "Ready to merge",
  commits: "New commits",
  snooze: "Snooze reminders",
  ai: "AI review results",
};
type Category = keyof typeof labels;
const schema = z.object({
  disabled: z.array(z.string()),
  days: z.array(z.number()),
  start: z.string(),
  end: z.string(),
  repos: z.record(z.enum(["all", "off", "direct"])),
});
export type Rules = z.infer<typeof schema>;
export const defaults: Rules = {
  disabled: [],
  days: [0, 1, 2, 3, 4, 5, 6],
  start: "",
  end: "",
  repos: {},
};
export const useAlertRules = () =>
  useStored("margin:alert-rules", defaults, (v): v is Rules => schema.safeParse(v).success);
export function category(item: Item, key: string): Category {
  const type = key.slice(item.pr.id.length + 1).split(":")[0];
  if (type === "requested" || type === "rereview") {
    const request = item.reasons.find((r) => r.kind === "review-requested");
    if (request?.teams.length || item.teamRequest) return "team";
    return "direct";
  }
  if (type && Object.hasOwn(labels, type)) return type as Category;
  return "reply";
}
export function allows(rules: Rules, repo: string, event: Category, now = new Date()) {
  const { start, end } = rules;
  const t =
    String(now.getHours()).padStart(2, "0") + ":" + String(now.getMinutes()).padStart(2, "0");
  const quiet =
    start && end && (start < end ? t >= start && t < end : start > end && (t >= start || t < end));
  const mode = rules.repos[repo];
  return (
    !quiet &&
    rules.days.includes(now.getDay()) &&
    !rules.disabled.includes(event) &&
    mode !== "off" &&
    (mode !== "direct" || event === "direct")
  );
}
