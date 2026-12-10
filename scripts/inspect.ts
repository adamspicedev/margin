// Prints what the dashboard would show, for checking the GitHub query from a terminal.
import { buildItems } from "../server/classify.ts";
import { fetchDashboardData } from "../server/github.ts";

const data = await fetchDashboardData();
console.log(data.viewer.login, data.rateLimit, {
  requested: data.requested.nodes.length,
  reviewed: data.reviewed.nodes.length,
  mine: data.mine.nodes.length,
});
for (const item of buildItems(data)) {
  console.log(
    item.bucket.padEnd(8),
    `${item.pr.repo}#${item.pr.number}`,
    item.reasons.map((r) => r.kind).join(","),
    "|",
    item.pr.title.slice(0, 50),
  );
}
