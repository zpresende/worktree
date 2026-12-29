import { lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { checkoutStatus, git, type Repository } from "../utils/git";
import { type Output } from "../new/output";
import {
  checkBranchCase,
  exactBranchTip,
  destination,
  registered,
  reserve,
} from "../new/repository";
import { registrations, type Tree } from "../remove/inspect";
import { checkoutSafety, checkCollisions } from "../sync/plan";
import { checkTracking } from "./tracking";
import { branches, type State } from "./branches";
import { bindReview, recorded, resolveReview, saveReview, remoteRepo, type Review } from "./review";
import { record } from "../open/history";

export function locate(repo: Repository, branch: string, directory: string) {
  const trees = registrations(repo.main);
  const existing = trees.filter((t) => t.branch === branch);
  if (existing.length > 1)
    throw new Error("Branch is checked out in multiple worktrees. Inspect git worktree list.");
  const tree = existing[0];
  if (tree && /\p{Cc}/u.test(tree.path))
    throw new Error("Cannot safely display a worktree path containing control characters.");
  if (tree) {
    if (tree.locked !== undefined) throw new Error("Locked worktree. Inspect git worktree list.");
    if (
      tree.stale ||
      !lstatSync(tree.path, { throwIfNoEntry: false })?.isDirectory() ||
      realpathSync(tree.path) !== tree.path ||
      !registered(repo, branch, tree.path) ||
      git(tree.path, ["rev-parse", "--show-toplevel"]) !== tree.path ||
      git(tree.path, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) !==
        git(repo.main, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) ||
      git(tree.path, ["symbolic-ref", "-q", "HEAD"], true) !== "refs/heads/" + branch
    )
      throw new Error(
        "Missing or invalid worktree. Inspect git worktree list and git worktree prune --dry-run.",
      );
    return { tree, path: tree.path };
  }
  git(repo.main, ["check-ref-format", "--branch", branch]);
  const path = destination(repo, directory, branch);
  if (trees.some((t) => t.path === path))
    throw new Error(
      "Destination is registered. Inspect git worktree list and git worktree prune --dry-run.",
    );
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw new Error("Destination already exists at " + path + ".");
  return { path, tree: undefined };
}

export function clean(tree: Tree, main: string, commit: string) {
  checkoutSafety(tree, main);
  checkCollisions({ tree, commit, fastForward: true, strategy: "ff-only" });
  const admin = git(tree.path, ["rev-parse", "--absolute-git-dir"]);
  if (lstatSync(join(admin, "index.lock"), { throwIfNoEntry: false }))
    throw new Error("Worktree index is locked.");
  if (checkoutStatus(tree.path, "all"))
    throw new Error("Uncommitted changes. Preserve them before updating.");
}

export function guard(
  repo: Repository,
  state: State,
  branch: string,
  directory: string,
  source: string | undefined,
  pr?: Review & { ref: string },
) {
  const local = "refs/heads/" + branch;
  function snapshot(current: State) {
    if (!current.refs.has(local)) checkBranchCase(repo.main, current.refs.keys(), branch);
    const owner = pr && resolveReview(repo.main, pr.number, pr.url);
    if (owner && owner.branch !== branch) throw new Error("PR ownership changed. Review it again.");
    const { path, tree } = locate(repo, branch, directory);
    const upstream = source ? current.refs.get(source) : undefined;
    if (!current.refs.has(local) && upstream?.remote) checkTracking(repo.main, upstream);
    return {
      path,
      tree,
      local: current.refs.get(local),
      source: upstream,
      review: owner ? owner.review : recorded(repo.main, branch),
      url: pr ? remoteRepo(repo.main, pr.remote) : undefined,
      head: pr ? git(repo.main, ["rev-parse", "-q", "--verify", pr.ref], true) : undefined,
    };
  }
  const before = snapshot(state);
  if (pr && (before.head !== pr.head || "https://" + before.url + "/pull/" + pr.number !== pr.url))
    throw new Error("The PR source changed. Review it again.");
  if (before.tree && before.tree.head !== before.local?.head)
    throw new Error("Branch moved. Review it again.");
  return {
    ...before,
    check() {
      if (JSON.stringify(snapshot(branches(repo))) !== JSON.stringify(before))
        throw new Error("The worktree or branch changed after review. Run worktree add again.");
    },
  };
}

export async function checkout(
  repo: Repository,
  plan: ReturnType<typeof guard>,
  branch: string,
  commit: string,
  out: Output,
  changed: () => void,
  pr?: Review,
) {
  const { path, tree, local, source } = plan;
  plan.check();
  const tracking = local ? local.upstream : pr ? "" : (source?.ref ?? "");
  if (!tree) {
    const release = reserve(path);
    // Mark ownership before Git can expose a checkout to hooks or another CLI.
    // A number alone is incomplete metadata, so readers refuse ordinary use.
    const marker = "branch." + branch + ".worktreePrNumber";
    let marked = false;
    try {
      if (pr && !local) {
        git(repo.main, ["config", "--local", "--add", marker, pr.number]);
        marked = true;
      }
      const args = local
        ? ["--no-guess-remote", path, branch]
        : ["--no-track", "-b", branch, path, commit];
      await out.git(
        repo.main,
        ["worktree", "add", ...args],
        "Checking out " + branch,
        "Checked out " + branch,
      );
      changed();
    } catch (error) {
      const attached = lstatSync(path, { throwIfNoEntry: false }) && registered(repo, branch, path);
      const tip = !local && exactBranchTip(repo.main, branch);
      if (attached || tip) changed();
      release();
      if (marked && pr) {
        if (attached && tip === commit) {
          // A post-checkout hook can fail after checkout. Preserve the PR identity
          // without granting automatic editor access to an incomplete review.
          saveReview(repo.main, branch, path, {
            number: pr.number,
            remote: pr.remote,
            url: pr.url,
            head: commit,
            source: "unknown",
          });
        } else if (!tip && !attached) {
          git(repo.main, ["config", "--local", "--unset", marker, "^" + pr.number + "$"]);
        }
      }
      throw error;
    }
    if (!local && tracking) git(path, ["branch", "--set-upstream-to=" + tracking, "--", branch]);
  }
  if (local && commit !== local.head) {
    const current = registrations(repo.main).find((t) => t.path === path);
    if (!current || current.branch !== branch || current.head !== local.head)
      throw new Error("The branch changed. Review it again.");
    clean(current, repo.main, commit);
    if (git(path, ["merge-base", local.head, commit]) !== local.head)
      throw new Error("Cannot fast-forward.");
    try {
      await out.git(
        path,
        ["merge", "--ff-only", "--no-autostash", "--no-overwrite-ignore", commit],
        "Updating " + branch,
        "Updated " + branch,
      );
    } finally {
      if (git(path, ["rev-parse", "HEAD"]) !== local.head) changed();
    }
  }
  const actual = branches(repo).refs.get("refs/heads/" + branch);
  if (
    !registered(repo, branch, path) ||
    actual?.head !== commit ||
    actual.upstream !== tracking ||
    git(path, ["rev-parse", "HEAD"]) !== commit
  )
    throw new Error(
      "Unexpected checkout, revision or upstream. Inspect git worktree list and git status.",
    );
  if (!tree) record(repo, path);
  if (pr && commit === pr.head && (!local || commit !== local.head)) {
    try {
      saveReview(repo.main, branch, path, {
        number: pr.number,
        remote: pr.remote,
        url: pr.url,
        head: commit,
        source: pr.source,
      });
    } catch (error) {
      throw new Error("Could not save PR review metadata. Inspect local Git settings. " + error);
    }
  } else if (!tree && plan.review) {
    // Recreating a kept review branch gives it a new registration.
    bindReview(repo.main, branch, path);
  }
}
