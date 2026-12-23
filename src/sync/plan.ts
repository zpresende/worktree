import { existsSync, readFileSync, lstatSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { loadConfiguration } from "../config/resolve";
import type { Preferences } from "../config/schema";
import { interactive, Output, visible } from "../new/output";
import { inspect, startingPoint, baseCommit } from "../new/repository";
import { Cancelled } from "../prompts/setup";
import { choose } from "../prompts/new";
import { recorded } from "../add/review";
import { registrations, type Tree } from "../remove/inspect";
import { git, type Repository } from "../utils/git";

export type Options = {
  all?: boolean;
  interactive?: boolean;
  base?: string;
  merge?: boolean;
  rebase?: boolean;
  ffOnly?: boolean;
  allowPublishedRebase?: boolean;
  fetch: boolean;
  resolveLockfiles?: boolean;
  install?: boolean;
  commands: boolean;
  open: boolean;
  dryRun?: boolean;
  verbose?: boolean;
};
export type Target = {
  tree: Tree;
  repo: Repository;
  settings: ReturnType<typeof loadConfiguration>["settings"];
};
export type Plan = Target & {
  base: string;
  ref: string;
  commit: string;
  incoming: number;
  strategy: Preferences["syncStrategy"];
  fastForward: boolean;
  published: boolean;
  remote?: string;
  upstream: string;
};

export function message(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}
export function list(value: string) {
  return value.split("\0").filter(Boolean);
}

// A hook can reject a commit even after Git has resolved every file.
export function pendingSyncOperation(gitDir: string) {
  if (existsSync(join(gitDir, "rebase-merge")) || existsSync(join(gitDir, "rebase-apply")))
    return "rebase";
  if (existsSync(join(gitDir, "MERGE_HEAD"))) return "merge";
}

export class ReviewCheckout extends Error {}

export function safety(tree: Tree, main: string) {
  const review = tree.branch && recorded(main, tree.branch);
  if (review)
    throw new ReviewCheckout(
      "PR review. Run worktree add --pr " + review.number + " from another checkout to refresh it.",
    );
  checkoutSafety(tree, main);
}

export function checkoutSafety(tree: Tree, main: string) {
  const { path, head, branch } = tree;
  if (tree.locked !== undefined)
    throw new Error("Locked worktree. Unlock it manually before syncing.");
  if (
    tree.stale ||
    !lstatSync(path, { throwIfNoEntry: false })?.isDirectory() ||
    realpathSync(path) !== path
  )
    throw new Error("Missing or invalid worktree. Inspect git worktree list.");
  const info = git(path, [
    "rev-parse",
    "--path-format=absolute",
    "--show-toplevel",
    "--git-common-dir",
    "--git-dir",
  ]).split("\n");
  if (
    info[0] !== path ||
    info[1] !== git(main, ["rev-parse", "--path-format=absolute", "--git-common-dir"]) ||
    !info[2]
  )
    throw new Error("Worktree registration changed. Inspect git worktree list.");
  const dir = info[2];
  const operation =
    pendingSyncOperation(dir) ??
    (existsSync(join(dir, "CHERRY_PICK_HEAD")) ? "cherry-pick" : undefined) ??
    (existsSync(join(dir, "REVERT_HEAD")) ? "revert" : undefined);
  if (operation)
    throw new Error(
      `A ${operation} is already in progress. Run git ${operation} --continue or git ${operation} --abort.`,
    );
  if (existsSync(join(dir, "BISECT_LOG")))
    throw new Error("A bisect is already in progress. Finish it with git bisect reset.");
  if (existsSync(join(dir, "sequencer")))
    throw new Error("Git operation in progress. Check git status.");
  if (!branch) throw new Error("Detached HEAD. Check out a branch before syncing.");
  if (!head || /^0+$/.test(head)) throw new Error("Make an initial commit before syncing.");
  if (
    git(path, ["symbolic-ref", "-q", "HEAD"], true) !== "refs/heads/" + branch ||
    git(path, ["rev-parse", "HEAD"]) !== head
  )
    throw new Error("Branch or commit changed. Run sync again.");
  const changes = git(path, [
    "status",
    "--porcelain",
    "--untracked-files=no",
    "--ignore-submodules=none",
  ]);
  if (changes) throw new Error("Uncommitted changes. Commit or stash them first.\n" + changes);
}

export function recheck(plan: Plan) {
  const { repo, tree } = plan;
  const current = registrations(repo.main).find((t) => t.path === tree.path);
  if (!current || current.head !== tree.head || current.branch !== tree.branch)
    throw new Error("Worktree changed since review. Run sync again.");
  safety(current, repo.main);
  if (!plan.incoming) return;
  checkCollisions(plan);
  if (plan.strategy === "rebase" && !plan.fastForward) {
    const status = publication(tree.path, tree.head, plan.commit, tree.branch!);
    if (status.published !== plan.published || status.upstream !== plan.upstream)
      throw new Error("Publication status changed. Review the branch again.");
  }
}

// Include ignored paths. A normal Git checkout may replace ignored files without warning.
export function checkCollisions({
  tree,
  commit,
  fastForward,
  strategy,
}: Pick<Plan, "tree" | "commit" | "fastForward" | "strategy">) {
  const { path, head } = tree;
  const others = list(git(path, ["ls-files", "--others", "-z"]));
  if (!others.length) return;
  const fold = git(path, ["config", "--bool", "--get", "core.ignorecase"], true) === "true";
  const normalize = (s: string) => (fold ? s.normalize().toLowerCase() : s);
  const incoming = list(
    git(path, [
      "diff",
      "--no-renames",
      "--name-only",
      "--diff-filter=ACMT",
      "-z",
      fastForward || strategy === "rebase" ? head : git(path, ["merge-base", head, commit]),
      commit,
      "--",
    ]),
  );
  // Replay can reintroduce a file that a later local commit deleted again.
  if (!fastForward && strategy === "rebase") {
    incoming.push(
      ...list(
        git(path, [
          "log",
          "--format=",
          "--name-only",
          "--no-renames",
          "-z",
          commit + ".." + head,
          "--",
        ]),
      ),
    );
  }
  const files = new Set(others.map(normalize));
  const dirs = new Set<string>();
  for (const file of files) {
    for (let i = file.indexOf("/"); i !== -1; i = file.indexOf("/", i + 1))
      dirs.add(file.slice(0, i));
  }
  for (const file of incoming) {
    let key = normalize(file);
    if (dirs.has(key))
      throw new Error("Untracked or ignored directory would be overwritten: " + visible(file));
    while (key) {
      if (files.has(key))
        throw new Error("Untracked or ignored file would be overwritten: " + visible(key));
      key = key.slice(0, Math.max(0, key.lastIndexOf("/")));
    }
  }
}

type State = ReturnType<typeof inspect>;
function baseFor(target: Target, state: State, opts: Options) {
  const requested = opts.base ?? target.settings.baseBranch;
  if (requested === "HEAD") throw new Error("Choose a named base branch with --base.");
  const base = startingPoint(target.repo, state, requested, true);
  if (!requested && !base.ref?.startsWith("refs/remotes/origin/")) {
    return {
      ...base,
      ref: undefined,
      name: "origin/HEAD",
      remote: state.remotes.includes("origin") ? "origin" : undefined,
    };
  }
  return base;
}

function publication(path: string, head: string, commit: string, branch: string) {
  const upstream = git(path, [
    "for-each-ref",
    "--format=%(upstream)",
    "refs/heads/" + branch,
  ]).split("\n")[0]!;
  if (upstream) {
    const ref = git(path, ["rev-parse", "--verify", "--quiet", "--end-of-options", upstream], true);
    if (!ref || git(path, ["rev-list", "-1", head + ".." + ref]))
      throw new Error(
        "Reconcile the missing or divergent upstream " + upstream + " before rebasing.",
      );
  }
  // A published ancestor can be rewritten even when the branch tip is unpublished.
  const local = Number(git(path, ["rev-list", "--count", commit + ".." + head]));
  const unpublished = Number(
    git(path, ["rev-list", "--count", commit + ".." + head, "--not", "--remotes"]),
  );
  const published = unpublished < local;
  return { published, upstream };
}

function resolvePlan(
  target: Target,
  state: State,
  opts: Options,
  commits: Map<string, string>,
): Plan {
  const { tree, settings } = target;
  const { path, head } = tree;
  const base = baseFor(target, state, opts);
  if (!base.ref && !opts.base && !settings.baseBranch)
    throw new Error(
      "Could not determine the base branch. Specify one with --base or set baseBranch in .worktree.json.",
    );
  const commit = commits.get(base.ref!) ?? baseCommit(base, state);
  commits.set(base.ref!, commit);
  const remote = base.ref?.startsWith("refs/remotes/")
    ? (base.remote ?? base.ref.split("/")[2])
    : undefined;
  if (remote && !state.remotes.includes(remote) && opts.fetch && !opts.dryRun)
    throw new Error(
      "Remote " + remote + " is unavailable. Use --no-fetch to use the cached branch.",
    );
  const protectedBase = remote && base.ref === "refs/remotes/" + remote + "/" + tree.branch;
  if (protectedBase && (opts.merge || opts.rebase))
    throw new Error("The base branch is protected. Use --ff-only.");
  const strategy =
    protectedBase || opts.ffOnly
      ? "ff-only"
      : opts.merge
        ? "merge"
        : opts.rebase
          ? "rebase"
          : settings.syncStrategy;
  const common = git(path, ["merge-base", head, commit], true);
  if (!common) throw new Error("Unrelated histories. Choose a related base branch.");
  const incoming = Number(git(path, ["rev-list", "--count", head + ".." + commit]));
  const fastForward = common === head;
  const plan: Plan = {
    ...target,
    base: base.name,
    ref: base.ref!,
    remote,
    commit,
    strategy,
    incoming,
    fastForward,
    published: false,
    upstream: "",
  };
  if (incoming) {
    if (!fastForward) {
      if (strategy === "ff-only")
        throw new Error("Cannot fast-forward. The branches have diverged.");
      if (strategy === "rebase") {
        if (git(path, ["rev-list", "--merges", "-1", commit + ".." + head]))
          throw new Error("Rebasing would rewrite merge commits. Use --merge instead.");
        Object.assign(plan, publication(path, head, commit, tree.branch!));
      }
    }
    checkCollisions(plan);
  }
  return plan;
}

export async function planSync(
  targets: Target[],
  opts: Options,
  out: Output,
  skip: (t: Tree, e: unknown) => void,
) {
  if (!targets.length) return [];
  const main = targets[0]!.repo.main;
  let state = inspect(targets[0]!.repo);
  const needs = new Map<Target, ReturnType<typeof baseFor>>();
  for (const target of targets) {
    try {
      needs.set(target, baseFor(target, state, opts));
    } catch (e) {
      skip(target.tree, e);
    }
  }
  // FETCH_HEAD describes what this fetch actually returned. Old tracking refs
  // can survive remote deletions. Do not silently use one as a fresh base.
  const fetched = new Map<string, string>();
  const failures = new Map<string, string>();
  const remotes = new Set([...needs.values()].map((b) => b.remote).filter((r): r is string => !!r));
  for (const remote of remotes) {
    if (opts.dryRun) continue;
    if (!opts.fetch) {
      out.warn("Using cached references for " + remote + ". They may be stale.");
      continue;
    }
    try {
      await out.git(
        main,
        [
          "fetch",
          "--no-recurse-submodules",
          "--no-prune",
          "--no-tags",
          "--refmap=",
          "--",
          remote,
          "+refs/heads/*:refs/remotes/" + remote + "/*",
        ],
        "Fetching " + remote,
        "Fetched " + remote,
        { LC_ALL: "C" },
      );
      const file = git(main, ["rev-parse", "--path-format=absolute", "--git-path", "FETCH_HEAD"]);
      for (const line of readFileSync(file, "utf8").split("\n")) {
        const match = /^([0-9a-f]+)\t[^\t]*\tbranch '([^\s]+)' of /.exec(line);
        if (match) fetched.set("refs/remotes/" + remote + "/" + match[2], match[1]!);
      }
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      failures.set(remote, "Could not fetch " + remote + ". " + message(e));
    }
  }
  if (remotes.size && opts.fetch && !opts.dryRun) state = inspect(targets[0]!.repo);
  const plans: Plan[] = [];
  const commits = new Map<string, string>();
  for (const [target, prior] of needs) {
    try {
      const failure = prior.remote && failures.get(prior.remote);
      if (failure)
        throw new Error(failure + (prior.ref ? "\nUse --no-fetch to use the cached branch." : ""));
      const plan = resolvePlan(target, state, opts, commits);
      if (plan.remote && opts.fetch && !opts.dryRun) {
        if (fetched.get(plan.ref) !== plan.commit)
          throw new Error(
            "Could not verify " +
              plan.base +
              " on " +
              plan.remote +
              ". Check the remote branch or select another base.",
          );
      }
      if (plan.published && !opts.allowPublishedRebase && !interactive && !opts.dryRun)
        throw new Error(
          "Published commits. Review interactively or supply --rebase --allow-published-rebase.",
        );
      plans.push(plan);
    } catch (e) {
      skip(target.tree, e);
    }
  }
  if (!opts.dryRun && !opts.allowPublishedRebase) {
    for (const plan of plans.filter((p) => p.published)) {
      out.warn(
        plan.tree.branch +
          " contains published commits. Rebasing will rewrite their history and may require a force push.",
      );
      const action = await choose("How would you like to proceed?", [
        "Merge instead",
        "Continue with rebase",
        "Cancel",
      ]);
      if (action === "Cancel") throw new Error("Cancelled before updating branches.");
      if (action === "Merge instead") plan.strategy = "merge";
    }
  }
  return plans;
}
