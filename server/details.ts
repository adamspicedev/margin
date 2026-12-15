import { z } from "zod";
import type { Details } from "../shared/types.ts";
import { graphql } from "./github.ts";
import { compareFiles, githubRest } from "./githubReview.ts";

const inputSchema = z.object({
  repo: z
    .string()
    .regex(/^[\w-]+\/[\w.-]+$/)
    .refine((r) => !/^\.+$/.test(r.split("/")[1] ?? "")),
  number: z.coerce.number().int().positive(),
  since: z
    .string()
    .regex(/^[a-f0-9]{40}$/)
    .optional(),
  head: z.string().regex(/^[a-f0-9]{40}$/),
});
const comment = z.object({
  url: z.string(),
  author: z.object({ login: z.string() }).nullable(),
  body: z.string(),
});
const comments = z.object({ nodes: z.array(comment), totalCount: z.number() });
const context = z.union([
  z.object({
    name: z.string(),
    status: z.string(),
    conclusion: z.string().nullable(),
    detailsUrl: z.string().nullable(),
  }),
  z.object({ context: z.string(), state: z.string(), targetUrl: z.string().nullable() }),
]);
const contexts = z.object({ nodes: z.array(context), totalCount: z.number() });
const threads = z.object({
  nodes: z.array(z.object({ path: z.string(), comments })),
  totalCount: z.number(),
});
const pr = z.object({
  body: z.string(),
  headRefOid: z.string(),
  changedFiles: z.number(),
  comments,
  reviews: comments,
  reviewThreads: threads,
  commits: z.object({
    nodes: z.array(
      z.object({ commit: z.object({ statusCheckRollup: z.object({ contexts }).nullable() }) }),
    ),
  }),
});
const query = `query Details($owner:String!,$name:String!,$number:Int!){
repository(owner:$owner,name:$name){pullRequest(number:$number){
body headRefOid changedFiles
reviews(last:50){totalCount nodes{author{login} body url}}
comments(last:50){totalCount nodes{author{login} body url}}
reviewThreads(last:50){totalCount nodes{path comments(last:20){totalCount nodes{author{login} body url}}}}
commits(last:1){nodes{commit{statusCheckRollup{contexts(first:100){totalCount nodes{
... on CheckRun{name status conclusion detailsUrl}
... on StatusContext{context state targetUrl}
}}}}}}
}}}`;
export async function fetchDetails(raw: unknown): Promise<Details> {
  const { repo, number, head, since } = inputSchema.parse(raw);
  const [owner, name] = repo.split("/");
  const loadFull = async () => {
    const res = await githubRest({ path: `/repos/${repo}/pulls/${number}/files?per_page=100` });
    if (!res.ok) throw new Error("Could not load changed files.");
    return z
      .array(
        z.object({
          filename: z.string(),
          patch: z.string().optional(),
          additions: z.number(),
          deletions: z.number(),
        }),
      )
      .parse(await res.json());
  };
  const files = since ? await compareFiles(repo, since, head) : await loadFull();
  const data = await graphql({ query, variables: { owner, name, number } });
  const {
    repository: { pullRequest: item },
  } = z.object({ repository: z.object({ pullRequest: pr }) }).parse(data);
  if (item.headRefOid !== head) throw new Error("This PR changed. Refresh your queue.");
  const checks = item.commits.nodes[0]?.commit.statusCheckRollup?.contexts;
  const flatten = (list: z.infer<typeof comments>, path?: string) =>
    list.nodes.map((c) => ({ login: c.author?.login ?? "ghost", body: c.body, url: c.url, path }));
  const partial = (list: { nodes: unknown[]; totalCount: number }) =>
    list.nodes.length < list.totalCount;
  return {
    description: item.body,
    comments: [
      ...flatten(item.comments),
      ...flatten(item.reviews).filter((r) => r.body.trim()),
      ...item.reviewThreads.nodes.flatMap((t) => flatten(t.comments, t.path)),
    ],
    checks:
      checks?.nodes.map((c) =>
        "name" in c
          ? { name: c.name, state: c.conclusion ?? c.status, url: c.detailsUrl ?? undefined }
          : { name: c.context, state: c.state, url: c.targetUrl ?? undefined },
      ) ?? [],
    files,
    incomplete:
      (since ? files.length >= 300 : files.length < item.changedFiles) ||
      partial(item.reviews) ||
      partial(item.comments) ||
      partial(item.reviewThreads) ||
      item.reviewThreads.nodes.some((t) => partial(t.comments)) ||
      Boolean(checks && partial(checks)),
  };
}
