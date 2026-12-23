import { spawnSync } from "node:child_process";
import { git } from "../utils/git";
import { Declined } from "../prompts/navigation";
import { choose } from "../prompts/new";
import { visible, type Output } from "../new/output";
import { prUrl, remoteRepo } from "./review";
import { refresh } from "./fetch";
import { UsageError } from "../new/naming";

function metadata(main: string, repo: string, number: string) {
  const result = spawnSync(
    "gh",
    [
      "pr",
      "view",
      number,
      "--repo",
      repo,
      "--json",
      "title,author,state,isDraft,baseRefName,headRefName,headRepository,headRepositoryOwner,isCrossRepository,headRefOid",
    ],
    {
      cwd: main,
      encoding: "utf8",
      timeout: 15000,
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
    },
  );
  if (result.status !== 0) return;
  try {
    const data = JSON.parse(result.stdout);
    if (typeof data?.headRefOid !== "string" || !data.headRefOid) return;
    const source = data.headRepositoryOwner?.login + "/" + data.headRepository?.name;
    return {
      head: data.headRefOid,
      fork: data.isCrossRepository === true,
      internal:
        data.isCrossRepository === false &&
        source.toLowerCase() === repo.slice(repo.indexOf("/") + 1),
      state: data.state,
      summary: visible(
        [
          data.title,
          data.author?.login && "@" + data.author.login,
          data.isDraft ? "Draft" : data.state,
          data.headRefName && source + " · " + data.headRefName + " → " + data.baseRefName,
        ]
          .filter(Boolean)
          .join(" · "),
      ),
    };
  } catch {
    return;
  }
}

export async function github(
  main: string,
  remotes: string[],
  number: string,
  url: string | undefined,
  opts: { remote?: string; dryRun?: boolean },
  fetch: boolean,
  ask: boolean,
  out: Output,
) {
  const request = url ? prUrl(url) : undefined;
  const sources = remotes
    .filter((r) => !opts.remote || opts.remote === r)
    .map((remote) => ({ remote, repo: remoteRepo(main, remote) }))
    .filter((s) => s.repo && (!request || s.repo === request.repo));
  if (!sources.length) {
    if (opts.remote && url) throw new UsageError("The PR URL does not match --remote.");
    throw new Error("No matching GitHub remote for this repository.");
  }
  if (sources.length > 1 && !ask)
    throw new Error(
      "Select a repository with --remote: " + sources.map((s) => s.remote).join(", "),
    );
  const remote =
    sources.length === 1
      ? sources[0]!.remote
      : await choose(
          "Which remote hosts this pull request?",
          sources.map((s) => s.remote),
        );
  const repo = sources.find((s) => s.remote === remote)!.repo!;
  const canonical = "https://" + repo + "/pull/" + number;
  const ref = "refs/worktree-reviews/" + Buffer.from(repo).toString("hex") + "/" + number;
  const cached = () => git(main, ["rev-parse", "-q", "--verify", ref + "^{commit}"], true);
  let head = cached();
  const fresh =
    fetch &&
    !opts.dryRun &&
    (await refresh(main, remote, out, ask, !!head, {
      repo,
      refspec: "+refs/pull/" + number + "/head:" + ref,
    }));
  if (fresh) head = cached();
  if (!head && !opts.dryRun) throw new Error("No cached PR revision. Retry with --fetch.");
  const info = fresh ? metadata(main, repo, number) : undefined;
  if (info && info.head !== head)
    throw new Error("The PR head changed. Run worktree add again to review the latest revision.");
  out.line("◇  PR #" + number + (info?.summary ? " · " + info.summary : ""));
  if (!fresh && head) out.warn("Using cached PR data. It may be stale.");
  if (info && ["CLOSED", "MERGED"].includes(info.state)) {
    out.warn("This pull request is " + info.state.toLowerCase() + ".");
    if (!ask) throw new Error("Review requires confirmation. Run worktree add interactively.");
    if ((await choose("Review this pull request?", ["Cancel", "Review"])) === "Cancel")
      throw new Declined();
  }
  if (!info?.internal) {
    if (opts.dryRun)
      out.line("│  Trust      Source unverified. Setup and opening require approval.");
    else
      out.warn(
        "Contributor fork or unverified source. Setup commands and editor extensions can run code from this pull request.",
      );
  }
  const source = info?.internal
    ? ("internal" as const)
    : info?.fork
      ? ("fork" as const)
      : ("unknown" as const);
  return { number, url: canonical, remote, head, ref, external: !info?.internal, source };
}
