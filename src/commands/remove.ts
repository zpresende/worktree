import { Back, navigable } from "../prompts/navigation";
import { reportFailure, prOption } from "../utils/cli";
import { prNumber, prUrl, resolveReview } from "../add/review";
import type { Command } from "commander";
import { match } from "../prompts/targets";
import { basename } from "node:path";
import { resolveConfiguration } from "../config/resolve";
import { UsageError } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import { name, pick, review } from "../prompts/remove";
import { execute } from "../remove/execute";
import { assess, bulkSkip, inside, snapshot, type Options, type Plan } from "../remove/inspect";
import { findRepository } from "../utils/git";

export function registerRemove(program: Command) {
  const cmd = program
    .command("remove")
    .alias("rm")
    .description("Remove worktrees and their local branches")
    .argument("[targets...]", "Branch names, refs/heads/<branch>, tickets or GitHub PR URLs")
    .optionsGroup("Selection options:")
    .addOption(prOption("Remove a local GitHub PR review"))
    .option(
      "-a, --all",
      "Select eligible worktrees in the configured directory, excluding the main and current checkouts",
    )
    .optionsGroup("Removal options:")
    .option("-k, --keep-branch", "Preserve local branches after removal")
    .option("-f, --force", "Allow discarding uncommitted changes")
    .option("-y, --yes", "Skip standard confirmation prompts")
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview removal without making changes")
    .option("-v, --verbose", "Show absolute paths and detailed output")
    .addHelpText(
      "after",
      "\nExamples:\n  worktree remove\n  worktree rm ACME-123 -k\n  worktree remove 1234 5678\n  worktree rm -p 456\n  worktree rm -anv",
    );
  cmd.action(async (targets: string[], opts: Options) => {
    try {
      await remove(targets, opts);
    } catch (error) {
      reportFailure(cmd.name(), error);
    }
  });
}

async function remove(targets: string[], opts: Options & { pr?: string }) {
  if (opts.pr !== undefined) {
    if (targets.length || opts.all)
      throw new UsageError("Cannot combine --pr with targets or --all.");
    targets = ["PR #" + prNumber(opts.pr)];
  }
  if (opts.all && targets.length)
    throw new UsageError("Cannot combine --all and explicit targets.");
  if (opts.force && opts.yes && (opts.all || targets.length !== 1))
    throw new UsageError(
      "--force and --yes require one explicit target. Bulk removal is not allowed.",
    );
  if (!opts.all && !targets.length && !interactive)
    throw new UsageError("Supply targets or --all outside an interactive terminal.");
  if (targets.some((t) => !t.trim())) throw new UsageError("Supply a nonempty target.");
  process.env.GIT_NO_LAZY_FETCH = "1";
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const repo = findRepository();
  if (!repo) throw new Error("Run worktree remove inside a Git repository.");
  const { values } = resolveConfiguration(repo, true);
  const ctx = snapshot(repo, values);
  const available = ctx.trees.filter(
    (t) => t.path !== repo.main && t.path !== repo.root && (!opts.all || inside(ctx.root, t.path)),
  );
  const out = new Output(false, !!opts.verbose);
  out.line(
    "┌  Remove worktree" +
      (opts.all || targets.length !== 1 ? "s" : "") +
      " · " +
      visible(basename(repo.main)),
  );
  const groups = [];
  for (const input of targets) {
    const url = prUrl(input);
    const number = opts.pr ?? url?.number;
    const owner = number && resolveReview(repo.main, number, url?.url, ctx.reviews);
    const matches = owner
      ? ctx.trees.filter((tree) => tree.branch === owner.branch)
      : await match(ctx.trees, input, values, opts.force && opts.yes);
    if (owner && (!owner.review || matches?.length !== 1))
      throw new Error("Expected one registered PR review for " + visible(input) + ".");
    if (matches && !matches.length)
      throw new Error(
        `No worktree found for ${visible(input)}. Run worktree remove to select an available worktree.`,
      );
    if (matches && matches.length > 1 && (!interactive || (opts.force && opts.yes))) {
      const refs = matches.map((t) => "refs/heads/" + t.branch).join("\n");
      const message = `Multiple worktrees match ${visible(input)}. Specify the full local ref.\n${refs}`;
      if (opts.force && opts.yes)
        throw new UsageError("--force and --yes require an unambiguous worktree. " + message);
      throw new Error(message);
    }
    groups.push({ input, trees: matches ?? available, picker: !matches || matches.length > 1 });
  }
  const candidates = groups.length ? [...new Set(groups.flatMap((g) => g.trees))] : available;
  const pool: Plan[] = [];
  const selected = new Set<Plan>();
  let blocked = 0;
  for (const tree of candidates) {
    try {
      const plan = assess(ctx, tree);
      pool.push(plan);
      if (opts.all) {
        const reason = bulkSkip(plan, opts);
        if (reason)
          out.warn(
            `Skipped ${name(plan, out)} — ${reason}${out.verbose ? " · " + visible(tree.path) : ""}`,
          );
        else selected.add(plan);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const reason =
        message +
        (tree.path === repo.root && repo.root !== repo.main ? "\n" + out.cd(repo.main) : "");
      blocked++;
      const target = tree.branch && !out.verbose ? tree.branch : visible(tree.path);
      if (groups.length === 1 && candidates.length === 1)
        throw new Error("Cannot remove " + target + ". " + reason);
      out.warn("Skipped " + target + " — " + reason);
    }
  }
  let picked = false;
  for (const group of groups) {
    const choices = pool.filter((plan) => group.trees.includes(plan.tree));
    const url = prUrl(group.input);
    if ((opts.pr || url) && (!choices[0]?.review || (url && choices[0].review.url !== url.url)))
      throw new Error("No matching registered PR review for " + visible(group.input) + ".");
    if (!choices.length)
      throw new Error("No eligible worktree for " + visible(group.input) + ". No changes made.");
    if (group.picker) {
      const chosen = await pick(
        choices,
        out,
        [],
        `Which worktrees should be removed for ${visible(group.input)}?`,
      );
      for (const plan of chosen) selected.add(plan);
      picked = true;
    } else selected.add(choices[0]!);
  }
  if (!targets.length && !opts.all && pool.length) {
    const chosen = pool.length === 1 ? pool : await pick(pool, out);
    for (const plan of chosen) selected.add(plan);
    picked = true;
  }
  if (!selected.size) {
    if (opts.dryRun) out.line("◇  Dry run · No changes will be made");
    out.line("└  Nothing to remove.");
    return;
  }
  let selection = [...selected];
  let actions;
  for (;;) {
    try {
      const reviewSelection = () =>
        review(selection, pool, picked ? { ...opts, yes: false } : opts, out);
      actions =
        picked && pool.length > 1 ? await navigable(reviewSelection) : await reviewSelection();
      break;
    } catch (error) {
      if (!(error instanceof Back)) throw error;
      selection = await pick(pool, out, selection);
    }
  }
  if (actions.length) {
    const skipped = opts.all
      ? pool.length + blocked - actions.length
      : selection.filter((plan) => !actions.some((action) => action.plan === plan)).length;
    await execute(repo, values, actions, out, skipped);
  }
}
