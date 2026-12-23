import { checkedIndex, checkRemovalContents } from "../utils/safety";
import { worktreeRoot } from "../config/directory";
import { resolveReview, reviewSettings } from "../add/review";
import { createHash } from "node:crypto";
import { dirname, join, relative, resolve, sep } from "node:path";
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import type { Values } from "../new/naming";
import { inspect, startingPoint } from "../new/repository";
import { visible } from "../new/output";
import { git, type Repository } from "../utils/git";

export type Options = {
  all?: boolean;
  keepBranch?: boolean;
  force?: boolean;
  yes?: boolean;
  dryRun?: boolean;
  verbose?: boolean;
};

export function registrations(main: string) {
  return git(main, ["worktree", "list", "--porcelain", "-z"])
    .split("\0\0")
    .filter(Boolean)
    .map((record) => {
      const fields = record.split("\0");
      const field = (key: string) =>
        fields.find((f) => f === key || f.startsWith(key + " "))?.slice(key.length + 1);
      const path = field("worktree");
      if (!path)
        throw new Error("Cannot identify a registered worktree. Inspect git worktree list.");
      const ref = field("branch");
      return {
        path,
        head: field("HEAD") ?? "",
        branch: ref?.startsWith("refs/heads/") ? ref.slice(11) : undefined,
        locked: field("locked"),
        stale: field("prunable") !== undefined,
      };
    });
}
export type Tree = ReturnType<typeof registrations>[number];

export function inside(root: string, path: string) {
  const child = relative(root, path);
  return child !== "" && child !== ".." && !child.startsWith(".." + sep);
}

export function snapshot(repo: Repository, values: Values) {
  const trees = registrations(repo.main);
  const root = worktreeRoot(repo.main, values.worktreeDirectory);
  const state = inspect(repo);
  const base = startingPoint(repo, state, values.baseBranch, false);
  const baseRef = base.ref === "HEAD" ? trees[0]?.head : base.ref;
  const name = (base.ref ?? base.name).replace(/^refs\/(heads|remotes)\//, "");
  const remote = base.ref?.startsWith("refs/heads/")
    ? undefined
    : (state.remoteOf(name) ??
      (base.ref?.startsWith("refs/remotes/") ? name.split("/")[0] : undefined));
  const protectedBranch = remote ? name.slice(remote.length + 1) : name;
  const common = realpathSync(
    git(repo.main, ["rev-parse", "--path-format=absolute", "--git-common-dir"]),
  );
  return {
    repo,
    trees,
    root,
    baseRef,
    protectedBranch,
    common,
    state,
    reviews: reviewSettings(repo.main),
  };
}
export type Snapshot = ReturnType<typeof snapshot>;

function identity(ctx: Snapshot, tree: Tree) {
  const { path, locked, head } = tree;
  if (path === ctx.repo.main) throw new Error("The main checkout is protected.");
  if (path === ctx.repo.root || inside(path, process.cwd()))
    throw new Error("You are inside this worktree. Switch to the main checkout first.");
  if (locked !== undefined)
    throw new Error(
      `Locked${locked ? ": " + visible(locked) : ""}. Unlock it manually before removing it.`,
    );
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (tree.stale || !stat)
    throw new Error(
      "Registered worktree is missing. Inspect git worktree list and git worktree prune --dry-run.",
    );
  if (
    !stat.isDirectory() ||
    realpathSync(path) !== path ||
    !lstatSync(join(path, ".git"), { throwIfNoEntry: false })?.isFile() ||
    !head
  )
    throw new Error("Unsafe directory or missing registration. Inspect git worktree list.");
  if (
    path === ctx.root ||
    ctx.trees.some((other) => inside(path, other.path)) ||
    inside(path, ctx.common)
  )
    throw new Error(
      "This directory is the worktree root or contains another checkout. Remove it manually.",
    );
  const [top, common, admin] = git(path, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
    "--git-dir",
  ]).split("\n");
  if (
    top !== path ||
    !common ||
    realpathSync(common) !== ctx.common ||
    !admin ||
    dirname(realpathSync(admin)) !== join(ctx.common, "worktrees")
  )
    throw new Error("Mismatched worktree registration. Inspect git worktree list.");
  const backlink = readFileSync(join(admin, "gitdir"), "utf8").replace(/\n$/, "");
  if (resolve(admin, backlink) !== join(path, ".git"))
    throw new Error("Mismatched worktree path. Inspect git worktree list.");
  for (const marker of [
    "MERGE_HEAD",
    "CHERRY_PICK_HEAD",
    "REVERT_HEAD",
    "rebase-apply",
    "rebase-merge",
    "sequencer",
    "BISECT_LOG",
    "index.lock",
  ]) {
    if (lstatSync(join(admin, marker), { throwIfNoEntry: false }))
      throw new Error(`Git operation in progress (${marker}). Finish or abort it first.`);
  }
  return [stat.dev, stat.ino, admin];
}

function workingFiles(path: string) {
  // Include staged object IDs and file metadata so an edit invalidates an earlier approval.
  const index = checkedIndex(path);
  for (const row of index.split("\0")) {
    if (/^.\s160000 /.test(row))
      throw new Error("Contains submodules. Handle this worktree manually.");
    if (/^.\s\d+ \w+ [123]\t/.test(row))
      throw new Error("Unresolved conflicts. Resolve them before removal.");
  }
  const status = git(path, [
    "--no-optional-locks",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.untrackedCache=false",
    "status",
    "--porcelain=v1",
    "-z",
    "--no-renames",
    "--untracked-files=all",
    "--ignored=matching",
    "--ignore-submodules=none",
  ]);
  const changes: string[] = [],
    ignored: string[] = [],
    generated: string[] = [];
  const digest = createHash("sha256").update(index).update(status);
  for (const row of status.split("\0").filter(Boolean)) {
    const code = row.slice(0, 2),
      file = row.slice(3);
    const stat = lstatSync(join(path, file), { throwIfNoEntry: false, bigint: true });
    if (stat) digest.update(`${stat.dev}:${stat.ino}:${stat.size}:${stat.ctimeNs};`);
    if (code === "!!") {
      const reproducible = /^(node_modules|dist)\/$/.test(file) && stat?.isDirectory();
      (reproducible ? generated : ignored).push(visible(file));
    } else {
      const label =
        code === "??"
          ? "Untracked"
          : code.includes("D")
            ? "Deleted"
            : code[0] !== " "
              ? "Staged"
              : "Modified";
      changes.push(`${label.padEnd(11)}${visible(file)}`);
    }
  }
  return { changes, ignored, generated, digest: digest.digest("hex") };
}

export function history(ctx: Snapshot, tree: Tree) {
  const { branch, head } = tree;
  const remoteBranches: string[] = [];
  const refs = git(ctx.repo.main, [
    "for-each-ref",
    "--format=%(refname)",
    "--contains=" + head,
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  ])
    .split("\n")
    .filter(Boolean);
  if (branch && !refs.includes("refs/heads/" + branch))
    throw new Error("Branch is missing or moved. Review the worktree again.");
  if (!branch && !refs.length)
    throw new Error(
      "Detached HEAD with unreferenced commits. Create a branch to preserve them first.",
    );
  if (branch) {
    for (const ref of ctx.state.branches.keys()) {
      if (!ref.startsWith("refs/remotes/")) continue;
      const name = ref.slice("refs/remotes/".length);
      const remote = ctx.state.remoteOf(name) ?? name.split("/")[0];
      if (name === remote + "/" + branch) remoteBranches.push(name);
    }
  }
  // Only discount history that was actually checked out for this PR.
  let review;
  if (branch && ctx.reviews.has(branch)) {
    const number = ctx.reviews.get(branch)?.get("number");
    if (!number) throw new Error("Incomplete PR review metadata. Inspect local Git settings.");
    const owner = resolveReview(ctx.repo.main, number, undefined, ctx.reviews);
    if (owner.branch !== branch || !owner.review)
      throw new Error("Inconsistent PR review metadata. Inspect local Git settings.");
    review = owner.review;
  }
  const reviewed =
    review &&
    (head === review.head ||
      git(ctx.repo.main, ["merge-base", review.head, head], true) === review.head)
      ? review.head
      : undefined;
  const published = refs.some((ref) => ref.startsWith("refs/remotes/"));
  const protectedBase =
    branch && (branch === ctx.protectedBranch || "refs/heads/" + branch === ctx.baseRef);
  const keepReason = !branch
    ? "Detached HEAD"
    : protectedBase
      ? "Protected base branch"
      : !ctx.baseRef && !published && !reviewed
        ? "Base unavailable"
        : undefined;
  const commits =
    branch && !protectedBase && !published
      ? git(ctx.repo.main, [
          "log",
          "--no-color",
          "--no-decorate",
          "--format=%h %s",
          head,
          "--not",
          "--remotes",
          ...(ctx.baseRef ? [ctx.baseRef] : []),
          ...(reviewed ? [reviewed] : []),
          "--",
        ])
          .split("\n")
          .filter(Boolean)
      : [];
  return { remoteBranches, keepReason, commits, refs, review };
}

export function assess(ctx: Snapshot, tree: Tree) {
  const id = identity(ctx, tree);
  const files = workingFiles(tree.path);
  checkRemovalContents(tree.path);
  const { refs, ...info } = history(ctx, tree);
  const stamp = JSON.stringify([id, tree, files.digest, info, ctx.baseRef, ctx.root]);
  return { tree, ...files, ...info, refs, stamp };
}
export type Plan = ReturnType<typeof assess>;
export type Action = { plan: Plan; keep: boolean };

export function risks(plan: Plan, keep: boolean) {
  return [
    plan.changes.length ? "Uncommitted changes" : "",
    plan.ignored.length ? "Ignored files" : "",
    !keep && plan.commits.length ? "Unpublished commits" : "",
  ].filter(Boolean);
}

export function bulkSkip(plan: Plan, opts: Options) {
  if (!plan.tree.branch) return "Detached HEAD";
  if (plan.ignored.length) return "Ignored files need individual review";
  if (plan.changes.length && !opts.force) return "Uncommitted changes";
  if (plan.commits.length && !opts.keepBranch && !plan.keepReason) return "Unpublished commits";
}
