import { checkedIndex } from "../utils/safety";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { inspect, startingPoint } from "../new/repository";
import { git, type Repository } from "../utils/git";
import type { Options } from "./message";

export function head(root: string) {
  return git(root, ["rev-parse", "--verify", "-q", "HEAD"], true);
}

function publication(root: string, branch: string, tip: string) {
  const match = git(root, [
    "for-each-ref",
    "--contains",
    tip,
    "--format=%(refname:strip=2)",
    "refs/remotes",
  ]).split("\n")[0];
  if (match)
    return (
      "This commit appears on " + match + " (cached). Amending it will rewrite published history."
    );
  const upstream = git(root, [
    "for-each-ref",
    "--format=%(upstream)",
    "refs/heads/" + branch,
  ]).split("\n")[0];
  if (upstream?.startsWith("refs/remotes/")) {
    const id = git(root, ["rev-parse", "--verify", "-q", upstream], true);
    if (id && !git(root, ["rev-list", "-1", tip + ".." + id])) return "";
  }
  return "Could not determine whether this commit was published from cached references.";
}

export function inspectCommit(repo: Repository, base: string | undefined, opts: Options) {
  const { root } = repo;
  const dir = git(root, ["rev-parse", "--absolute-git-dir"]);
  for (const [marker, action] of [
    ["rebase-apply", "rebase"],
    ["rebase-merge", "rebase"],
    ["MERGE_HEAD", "merge"],
    ["CHERRY_PICK_HEAD", "cherry-pick"],
    ["REVERT_HEAD", "revert"],
  ] as const) {
    if (existsSync(join(dir, marker)))
      throw new Error(
        `A ${action} is in progress. Resolve conflicts and run git ${action} --continue when ready.`,
      );
  }
  if (existsSync(join(dir, "BISECT_LOG"))) throw new Error("Finish the bisect before committing.");
  if (existsSync(join(dir, "sequencer")))
    throw new Error("Git operation in progress. Check git status.");
  checkedIndex(root);
  if (git(root, ["ls-files", "-u", "-z"]))
    throw new Error("Resolve all conflicts before committing.");
  const ref = git(root, ["symbolic-ref", "-q", "HEAD"], true);
  if (!ref.startsWith("refs/heads/"))
    throw new Error("Detached HEAD. Check out a branch before committing.");
  const branch = ref.slice(11);
  const tip = head(root);
  const state = inspect(repo);
  const point = startingPoint(repo, state, base, false, "origin");
  // Automatic detection stops at origin. A local checkout alone is not evidence of a base.
  const remoteName = (point.ref ?? base ?? "").replace(/^refs\/remotes\//, "");
  const remote = state.remoteOf(remoteName) ?? remoteName.split("/")[0]!;
  const local = point.ref?.startsWith("refs/heads/")
    ? point.ref.slice(11)
    : base?.replace(/^refs\/heads\//, "");
  const protectedBranch =
    !!(base || point.ref?.startsWith("refs/remotes/origin/")) &&
    (local === branch ||
      (!point.ref?.startsWith("refs/heads/") && remoteName === remote + "/" + branch));
  if (opts.amend) {
    if (!tip) throw new Error("There is no previous commit to amend.");
    if (protectedBranch)
      throw new Error("Cannot amend a commit on the base branch " + branch + ".");
    if (git(root, ["show", "-s", "--format=%P", tip]).includes(" "))
      throw new Error("Cannot amend a merge commit.");
  }
  return {
    dir,
    branch,
    tip,
    protectedBranch,
    publication: opts.amend ? publication(root, branch, tip) : "",
  };
}

export function pushAdvice(root: string, branch: string, oldTip: string, amend: boolean) {
  const [upstream, push] = git(root, [
    "for-each-ref",
    "--format=%(upstream)%09%(push)",
    "refs/heads/" + branch,
  ])
    .split("\n")[0]!
    .split("\t");
  if (
    !upstream ||
    upstream !== push ||
    !upstream.startsWith("refs/remotes/") ||
    !upstream.endsWith("/" + branch)
  )
    return;
  const id = git(root, ["rev-parse", "--verify", "-q", upstream], true);
  if (!id) return;
  if (git(root, ["rev-list", "-1", id + "..HEAD"]) && !git(root, ["rev-list", "-1", "HEAD.." + id]))
    console.log("└  Push your changes with git push");
  else if (amend && id === oldTip)
    console.error("Review the rewritten history before pushing with git push --force-with-lease.");
}
