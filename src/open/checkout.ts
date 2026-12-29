import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { detachedReview, recorded, remoteRepo, prUrl, type reviewSettings } from "../add/review";
import { visible } from "../new/output";
import { registrations, type Tree } from "../remove/inspect";
import { git, previewFilters, type Repository } from "../utils/git";
import { identity } from "./history";

const inspect = "Inspect git worktree list and git worktree prune --dry-run.";
const commonDirectories = new WeakMap<Repository, string>();
function commonDirectory(repo: Repository) {
  let directory = commonDirectories.get(repo);
  if (!directory) {
    directory = realpathSync(
      git(repo.root, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
    );
    commonDirectories.set(repo, directory);
  }
  return directory;
}

export function label(tree: Tree) {
  return tree.branch ?? visible(basename(tree.path)) + " · " + tree.head.slice(0, 8);
}

// During a rebase Git reports a detached HEAD even for a registered PR branch.
function rebasingBranch(admin: string) {
  for (const operation of ["rebase-merge", "rebase-apply"]) {
    const file = join(admin, operation, "head-name");
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile())
      return readFileSync(file, "utf8")
        .trim()
        .match(/^refs\/heads\/(.+)$/)?.[1];
  }
}

export function check(repo: Repository, tree: Tree, records?: ReturnType<typeof reviewSettings>) {
  const { path, branch, head } = tree;
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat || tree.stale) throw new Error("Missing worktree at " + visible(path) + ". " + inspect);
  const mismatch = new Error("Invalid worktree registration at " + visible(path) + ". " + inspect);
  if (/\p{Cc}/u.test(path) || !stat.isDirectory() || realpathSync(path) !== path) throw mismatch;
  accessSync(path, constants.R_OK | constants.X_OK);
  const marker = join(path, ".git");
  const main = path === repo.main;
  const dot = lstatSync(marker, { throwIfNoEntry: false });
  if (!dot || !(dot.isFile() || (main && dot.isDirectory()))) throw mismatch;
  const unborn = /^0+$/.test(head);
  const [top, common, admin, symbolic] = git(path, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
    "--git-dir",
    ...(unborn ? [] : ["--symbolic-full-name", "HEAD"]),
  ]).split("\n");
  if (top !== path || !common || !admin || realpathSync(common) !== commonDirectory(repo))
    throw mismatch;
  if (main) {
    if (realpathSync(admin) !== realpathSync(common)) throw mismatch;
  } else {
    if (dirname(realpathSync(admin)) !== join(realpathSync(common), "worktrees")) throw mismatch;
    const backlink = readFileSync(join(admin, "gitdir"), "utf8").replace(/\n$/, "");
    if (resolve(admin, backlink) !== marker) throw mismatch;
  }
  const ref = unborn ? git(path, ["symbolic-ref", "-q", "HEAD"], true) : symbolic;
  if (ref !== (branch ? "refs/heads/" + branch : "HEAD")) throw mismatch;
  const id = identity(path);
  const reviewBranch = branch ?? rebasingBranch(admin);
  const review = reviewBranch
    ? recorded(repo.main, reviewBranch, records)
    : detachedReview(repo.main, id, head, records);
  if (review && remoteRepo(repo.main, review.remote) !== prUrl(review.url)?.repo)
    throw new Error(
      "The recorded PR repository does not match the remote. Inspect local Git settings.",
    );
  const source = review && (review.head === head ? review.source : "unknown");
  const stamp = JSON.stringify([id, stat.dev, stat.ino, admin, branch, head, review]);
  return {
    tree,
    id,
    admin,
    stamp,
    review,
    source,
    name: review ? "PR #" + review.number : label(tree),
  };
}
export type Target = ReturnType<typeof check>;

// Pin the actual checkout, including the Git directory, marker and revision,
// before handing control to an approval prompt or a project command.
export function captureCheckout(
  repo: Repository,
  path: string,
  branch: string | undefined,
  commit: string,
) {
  const tree = registrations(repo.main).find((t) => t.path === path);
  if (!tree || tree.branch !== branch || tree.head !== commit || tree.locked !== undefined)
    throw new Error(
      "Unexpected checkout, branch or revision. Inspect git worktree list and git status.",
    );
  return check(repo, tree);
}

export function recheck(repo: Repository, target: Target, recovery = "Run worktree open again.") {
  const live = registrations(repo.root).find((t) => t.path === target.tree.path);
  if (!live || live.locked !== target.tree.locked || check(repo, live).stamp !== target.stamp)
    throw new Error("The worktree changed after selection. " + recovery);
}

export function state(repo: Repository, target: Target) {
  const { tree, admin, review } = target;
  const badges: string[] = [];
  if (existsSync(join(admin, "rebase-apply")) || existsSync(join(admin, "rebase-merge")))
    badges.push("Rebase");
  if (existsSync(join(admin, "MERGE_HEAD"))) badges.push("Merge");
  if (tree.locked !== undefined) badges.push("Locked");
  if (review) badges.push("Review");
  if (tree.path === repo.main) badges.push("Main");
  if (tree.path === repo.root) badges.push("Current");
  return badges;
}

export async function changes(target: Target) {
  const proc = Bun.spawn(
    [
      "git",
      "--no-optional-locks",
      ...previewFilters(target.tree.path).args,
      "status",
      "--porcelain",
      "-z",
      "--ignore-submodules=all",
    ],
    {
      cwd: target.tree.path,
      stdout: "pipe",
      stderr: "ignore",
      stdin: "ignore",
    },
  );
  const result = await new Response(proc.stdout).text();
  if (await proc.exited) return "Status unavailable";
  return /(?:^|\0)(?:DD|AU|UD|UA|DU|AA|UU) /.test(result) ? "Conflict" : result ? "Changes" : "";
}
