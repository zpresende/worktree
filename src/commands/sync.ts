import { hasBash, requireBash } from "../utils/requirements";
import { InvalidConfig } from "../config/files";
import { reportFailure, diagnostic } from "../utils/cli";
import type { Command } from "commander";
import { basename } from "node:path";
import { baseBranch } from "../config/schema";
import { loadConfiguration, resolveConfiguration } from "../config/resolve";
import { UsageError } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import { pickPaths } from "../prompts/remove";
import { Cancelled } from "../prompts/navigation";
import { match } from "../prompts/targets";
import { registrations, type Tree } from "../remove/inspect";
import { Approvals, StopSync } from "../sync/commands";
import { conflicts, execute, offerEditor, preview, previewSteps, recovery } from "../sync/execute";
import {
  message,
  pendingSyncOperation,
  planSync,
  recheck,
  ReviewCheckout,
  safety,
  type Options,
  type Plan,
  type Target,
} from "../sync/plan";
import { findRepository, git, type Repository } from "../utils/git";

export function registerSync(program: Command) {
  const cmd = program
    .command("sync")
    .description("Update worktrees from their base branches")
    .argument("[targets...]", "Branch names, full local refs, ticket numbers or ticket IDs")
    .optionsGroup("Selection options:")
    .option(
      "-a, --all",
      "Sync all linked worktrees in this repository, including those outside the configured directory, except PR reviews",
    )
    .option("-i, --interactive", "Select worktrees interactively")
    .optionsGroup("Synchronization options:")
    .option("-b, --base <branch>", "Override the base branch")
    .option("-m, --merge", "Merge the base branch")
    .option("-r, --rebase", "Rebase onto the base branch")
    .option("--ff-only", "Allow fast-forward updates only")
    .option("--no-fetch", "Use cached remote references")
    .option("--allow-published-rebase", "Allow --rebase to rewrite published commits")
    .optionsGroup("Conflict resolution options:")
    .option("--resolve-lockfiles", "Enable automatic lockfile resolution")
    .option("--no-resolve-lockfiles", "Resolve lockfile conflicts manually")
    .optionsGroup("Post-sync options:")
    .option("--install", "Install dependencies when needed")
    .option("--no-install", "Skip dependency installation")
    .option("--no-commands", "Skip custom post-sync commands")
    .option("--no-open", "Skip the editor prompt on conflicts")
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview synchronization using local information")
    .option("-v, --verbose", "Show absolute paths and detailed output")
    .addHelpText(
      "after",
      "\nExamples:\n  worktree sync\n  worktree sync 1234 5678 --rebase\n  worktree sync -i\n  worktree sync --all --dry-run",
    );
  const seen = new Set<string>();
  for (const opt of cmd.options) cmd.on("option:" + opt.name(), () => seen.add(opt.name()));
  cmd.action(async (targets: string[], opts: Options) => {
    const out = new Output(false, !!opts.verbose);
    const updated = new Set<string>();
    try {
      for (const group of [
        ["all", "interactive"],
        ["merge", "rebase", "ff-only"],
        ["install", "no-install"],
        ["resolve-lockfiles", "no-resolve-lockfiles"],
      ]) {
        const flags = group.filter((f) => seen.has(f));
        if (flags.length > 1)
          throw new UsageError("Cannot combine --" + flags.join(" and --") + ".");
      }
      if ((opts.all || opts.interactive) && targets.length)
        throw new UsageError("Cannot combine explicit targets with --all or --interactive.");
      if (opts.interactive && !interactive)
        throw new UsageError("--interactive requires a terminal.");
      if (opts.allowPublishedRebase && !opts.rebase)
        throw new UsageError("--allow-published-rebase requires --rebase.");
      if (opts.base !== undefined && !baseBranch.safeParse(opts.base).success)
        throw new UsageError("Supply a valid branch name with --base.");
      if (targets.some((t) => !t.trim())) throw new UsageError("Supply a nonempty target.");
      await sync(targets, opts, out, updated);
    } catch (error) {
      reportFailure(cmd.name(), error, {
        partial: updated.size > 0,
        recovery: updated.size
          ? "Updated or in progress: " + [...updated].join(", ") + ". Check git status."
          : undefined,
      });
    }
  });
}

async function select(repo: Repository, inputs: string[], opts: Options) {
  const { values } = resolveConfiguration(repo, true);
  const trees = registrations(repo.main);
  if (opts.all) return trees.filter((t) => t.path !== repo.main);
  if (!inputs.length && !opts.interactive) {
    const current = trees.find((t) => t.path === repo.root);
    if (!current) throw new Error("Cannot identify the current worktree.");
    return [current];
  }
  const selected = new Set<Tree>();
  for (const input of inputs.length ? inputs : [""]) {
    const choices = input ? await match(trees, input, values) : undefined;
    if (choices?.length === 0) throw new Error("No worktree found for " + visible(input) + ".");
    if (choices?.length === 1) {
      selected.add(choices[0]!);
      continue;
    }
    const pool = choices ?? trees;
    if (!interactive)
      throw new Error(
        "Multiple worktrees match " +
          visible(input) +
          ". Specify a full ref.\n" +
          pool.map((t) => "refs/heads/" + t.branch).join("\n"),
      );
    const options = pool.map((tree) => {
      let reason = "";
      try {
        safety(tree, repo.main);
      } catch (e) {
        reason = message(e).split("\n")[0]!;
      }
      return {
        value: tree.path,
        label:
          (tree.branch ?? visible(tree.path)) +
          "  " +
          (reason || (tree.path === repo.root ? "Current" : "")),
        disabled: !!reason,
      };
    });
    const eligible = options.filter((o) => !o.disabled);
    if (!eligible.length)
      throw new Error("No eligible worktrees.\n" + options.map((o) => o.label).join("\n"));
    const paths = await pickPaths(
      options,
      "Which worktrees would you like to sync?",
      eligible.filter((o) => o.value === repo.root).map((o) => o.value),
      opts.dryRun ? "preview" : "sync",
    );
    for (const tree of pool)
      if (paths.includes(tree.path) && eligible.some((o) => o.value === tree.path))
        selected.add(tree);
  }
  return [...selected];
}

async function sync(inputs: string[], opts: Options, out: Output, updated: Set<string>) {
  process.env.GIT_NO_LAZY_FETCH = "1";
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const repo = findRepository();
  if (!repo) throw new Error("Run worktree sync inside a Git repository.");
  out.line(
    "┌  Sync worktree" +
      (opts.all || opts.interactive || inputs.length > 1 ? "s" : "") +
      " · " +
      visible(basename(repo.main)),
  );
  if (opts.dryRun) out.line("◇  Dry run · No changes will be made");
  const trees = await select(repo, inputs, opts);
  if (!trees.length) {
    out.line("└  No linked worktrees to sync.");
    return;
  }
  const counts = { synced: 0, current: 0, skipped: 0, failed: 0, excluded: 0 };
  const skip = (tree: Tree, e: unknown) => {
    if (opts.all && e instanceof ReviewCheckout) {
      counts.excluded++;
      out.line("│  Excluded " + tree.branch + " · " + e.message);
      return;
    }
    counts.skipped++;
    const reason = "Skipped " + (tree.branch ?? visible(tree.path)) + " · " + message(e);
    if (trees.length === 1) console.error(diagnostic(reason));
    else out.warn(reason);
  };
  const targets: Target[] = [];
  for (const tree of trees) {
    try {
      safety(tree, repo.main);
    } catch (e) {
      if (e instanceof InvalidConfig) throw e;
      skip(tree, e);
      continue;
    }
    const target = { root: tree.path, main: repo.main };
    const { settings } = loadConfiguration(target, true);
    targets.push({ tree, repo: target, settings });
  }
  if (counts.excluded === trees.length) {
    out.line("└  No eligible worktrees to sync.");
    return;
  }
  const plans = await planSync(targets, opts, out, skip);
  // Check all predictable steps before updating the first checkout. Conflicts
  // and the final merged configuration can introduce additional commands.
  if (!opts.dryRun && !hasBash()) {
    for (const plan of plans) {
      if (!plan.incoming || (!opts.commands && opts.install === false)) continue;
      if (previewSteps(plan, opts, out).commands.length) requireBash("--no-commands --no-install");
    }
  }
  const approvals = new Approvals(repo.main);
  const paused: Plan[] = [];
  for (const plan of plans) {
    const { tree } = plan;
    if (opts.verbose)
      out.line(
        "│  " + visible(tree.path) + " · " + plan.base + " " + plan.commit + " · " + plan.strategy,
      );
    if (opts.dryRun) {
      try {
        preview(plan, opts, out);
      } catch (e) {
        if (e instanceof InvalidConfig) throw e;
        skip(tree, e);
      }
      continue;
    }
    try {
      recheck(plan);
    } catch (e) {
      skip(tree, e);
      continue;
    }
    try {
      await execute(plan, opts, out, approvals, trees.length > 1, () => updated.add(tree.branch!));
      if (plan.incoming) counts.synced++;
      else counts.current++;
    } catch (e) {
      let files: string[] = [];
      let operation: "merge" | "rebase" | undefined;
      try {
        operation = pendingSyncOperation(git(tree.path, ["rev-parse", "--absolute-git-dir"]));
        if (operation || git(tree.path, ["rev-parse", "HEAD"]) !== tree.head)
          updated.add(tree.branch!);
        if (operation) files = conflicts(tree.path);
      } catch {
        /* The directory may have disappeared since review. */
      }
      if (operation) {
        if (files.length) paused.push(plan);
        recovery(plan, operation, files, out, repo.root);
      }
      if (e instanceof Cancelled || e instanceof StopSync) throw e;
      counts.failed++;
      console.error(diagnostic(tree.branch + " · " + message(e)));
    }
  }
  if (opts.dryRun) out.line("└  Preview based on local and cached remote references.");
  else {
    if (trees.length > 1)
      out.line(
        `└  ${counts.synced} synced · ${counts.current} up to date · ${counts.skipped} skipped${counts.excluded ? ` · ${counts.excluded} excluded` : ""} · ${counts.failed} need${counts.failed === 1 ? "s" : ""} attention`,
      );
    else if (counts.synced) out.line("└  Worktree synced successfully.");
    else if (counts.skipped) out.line("└  Worktree skipped.");
    if (opts.open && paused.length) await offerEditor(paused, out);
  }
  if (counts.skipped || counts.failed) process.exitCode = updated.size ? 3 : 1;
}
