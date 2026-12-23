import { lstatSync, realpathSync, rmdirSync } from "node:fs";
import { dirname } from "node:path";
import { setImmediate } from "node:timers/promises";
import { styleText } from "node:util";
import { type Values } from "../new/naming";
import { type Output, visible } from "../new/output";
import { Cancelled } from "../prompts/navigation";
import { forgetAfterRemoval } from "../open/history";
import { git, type Repository } from "../utils/git";
import {
  assess,
  history,
  inside,
  registrations,
  snapshot,
  type Action,
  type Snapshot,
} from "./inspect";

function cleanup(root: string, path: string) {
  if (!inside(root, path)) return;
  for (let parent = dirname(path); parent !== root; parent = dirname(parent)) {
    if (realpathSync(parent) !== parent) return;
    try {
      rmdirSync(parent);
    } catch (error) {
      if (["ENOTEMPTY", "EEXIST", "ENOENT"].includes((error as NodeJS.ErrnoException).code ?? ""))
        return;
      throw error;
    }
  }
}

function verify(ctx: Snapshot, action: Action, deleting: Set<string>) {
  const tree = ctx.trees.find((t) => t.path === action.plan.tree.path);
  const current = tree && assess(ctx, tree);
  if (
    !current ||
    current.stamp !== action.plan.stamp ||
    (!current.tree.branch && !current.refs.some((ref) => !deleting.has(ref)))
  )
    throw new Error("The worktree changed after review. Review it again before removal.");
}

function deleteBranch(ctx: Snapshot, { plan }: Action) {
  const { tree } = plan;
  const branch = tree.branch!;
  if (ctx.trees.some((item) => item.branch === branch))
    throw new Error("The branch is checked out elsewhere. Inspect git worktree list.");
  const now = history(ctx, tree);
  if (
    JSON.stringify(now.review) !== JSON.stringify(plan.review) ||
    now.keepReason ||
    now.commits.join("\n") !== plan.commits.join("\n")
  )
    throw new Error("Branch protection or commit history changed. Inspect the branch manually.");
  // Compare and delete atomically. A branch that moved after review must survive.
  git(ctx.repo.main, ["update-ref", "--no-deref", "-d", "refs/heads/" + branch, tree.head]);
}

// update-ref protects the reviewed tip but leaves branch settings behind.
// Match the exact subsection, including dots and case, and leave included files alone.
function clearBranchSettings(main: string, branch: string) {
  const config = ["config", "--local", "--no-includes"];
  const keys = git(main, [...config, "--null", "--name-only", "--list"]).split("\0");
  for (const key of new Set(keys)) {
    if (key.slice(0, key.lastIndexOf(".")) !== "branch." + branch) continue;
    if (git(main, ["rev-parse", "--verify", "--quiet", "refs/heads/" + branch], true))
      throw new Error("The branch was recreated. Inspect its local settings manually.");
    git(main, [...config, "--unset-all", key]);
  }
}

export async function execute(
  repo: Repository,
  values: Values,
  actions: Action[],
  out: Output,
  skipped: number,
) {
  const deleting = new Set(
    actions.filter((a) => !a.keep).map((a) => "refs/heads/" + a.plan.tree.branch),
  );
  for (const { plan } of actions) {
    if (!plan.tree.branch && !plan.refs.some((ref) => !deleting.has(ref)))
      throw new Error(
        "A detached commit depends on a selected branch. Keep the branch or deselect that worktree.",
      );
  }
  let removed = 0,
    deleted = 0,
    failed = 0,
    attempted = 0,
    interrupted = false;
  const interrupt = () => {
    interrupted = true;
  };
  process.on("SIGINT", interrupt);
  try {
    out.line("◇  Removing " + (actions.length === 1 ? "worktree" : "worktrees"));
    for (const action of actions) {
      // Let pending Ctrl+C events run between synchronous Git checks and the next removal.
      await setImmediate();
      if (interrupted) break;
      const { tree, changes } = action.plan;
      const forget = forgetAfterRemoval(repo, tree.path);
      const label = tree.branch ?? visible(out.directory(tree.path));
      let gone = false,
        started = false,
        branchDeleted = false;
      attempted++;
      try {
        verify(snapshot(repo, values), action, deleting);
        await setImmediate();
        if (interrupted) throw new Cancelled();
        started = true;
        await out.git(
          repo.main,
          ["worktree", "remove", ...(changes.length ? ["--force"] : []), "--", tree.path],
          "Removing " + label,
          "Removed " + label,
        );
        const after = snapshot(repo, values);
        if (
          lstatSync(tree.path, { throwIfNoEntry: false }) ||
          after.trees.some((t) => t.path === tree.path)
        )
          throw new Error("Directory or registration remains. Inspect git worktree list.");
        gone = true;
        removed++;
        await setImmediate();
        if (interrupted) throw new Cancelled();
        if (!action.keep) {
          deleteBranch(after, action);
          deleted++;
          branchDeleted = true;
          if (actions.length === 1 || out.verbose) out.line("│  Deleted local branch " + label);
          try {
            clearBranchSettings(repo.main, tree.branch!);
          } catch (error) {
            throw new Error(
              `The local branch was deleted. Check its remaining Git settings. ${error}`,
              { cause: error },
            );
          }
        } else if (tree.branch) out.line("│  Kept local branch " + label);
        cleanup(after.root, tree.path);
      } catch (error) {
        if (error instanceof Cancelled) interrupted = true;
        failed++;
        if (started && !gone) {
          const missing = !lstatSync(tree.path, { throwIfNoEntry: false });
          const unregistered = !registrations(repo.main).some((t) => t.path === tree.path);
          if (missing && unregistered) {
            gone = true;
            removed++;
          } else if (missing || unregistered) {
            process.exitCode = 3;
            out.warn(
              "Incomplete removal. Inspect " + visible(tree.path) + " and git worktree list.",
            );
          }
        }
        const reason = error instanceof Error ? error.message : String(error);
        const guidance =
          gone && !action.keep && !branchDeleted
            ? " Inspect the local branch before retrying cleanup."
            : "";
        const state =
          gone && !action.keep && !branchDeleted
            ? "Worktree removed, but local branch deletion " +
              (interrupted ? "was interrupted." : "failed.")
            : gone
              ? "Worktree removed with incomplete cleanup."
              : "Removal stopped.";
        console.error(
          styleText("red", "✗") + "  " + label + " — " + state + " " + reason + guidance,
        );
      } finally {
        if (gone) forget();
      }
    }
  } finally {
    process.off("SIGINT", interrupt);
  }
  if (interrupted || failed || actions.length > 1 || skipped) {
    out.line(
      `◇  Removal summary\n│  Worktrees removed       ${removed}\n│  Local branches deleted  ${deleted}\n│  Skipped                 ${skipped}\n│  Failed                  ${failed}\n│  Unattempted             ${actions.length - attempted}`,
    );
  }
  if (interrupted) throw new Cancelled();
  if (failed) process.exitCode = removed || process.exitCode === 3 ? 3 : 1;
  out.done(failed ? "Completed with errors" : "Removal complete");
}
