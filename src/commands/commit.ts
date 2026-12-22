import { execute } from "../commit/execute";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import type { Command } from "commander";
import { Snapshot } from "../commit/index";
import type { Options } from "../commit/message";
import { inspectCommit } from "../commit/safety";
import { InvalidConfig } from "../config/files";
import { loadConfiguration } from "../config/resolve";
import { UsageError } from "../new/naming";
import { interactive, visible } from "../new/output";
import { permission, planCommit } from "../prompts/commit";
import { Cancelled } from "../prompts/setup";
import { findRepository, git } from "../utils/git";

export function registerCommit(program: Command) {
  const cmd = program
    .command("commit")
    .description("Create or amend a commit in the current checkout")
    .argument("[type]", "Optional commit type before the message")
    .argument("[message]", "Description (quote multiple words)")
    .optionsGroup("File selection:")
    .option("-a, --all", "Include all changes in this checkout, including new unignored files")
    .option("--staged", "Require and commit only staged changes")
    .option("-i, --interactive", "Review files and commit details")
    .optionsGroup("Commit message:")
    .option("-s, --scope <scope>", "Specify the commit scope")
    .option("-t, --ticket <ticket>", "Override the ticket ID or number")
    .option("--no-ticket", "Omit the ticket or ticketless label")
    .option("-b, --body <body>", "Set the commit body")
    .option("--breaking", "Mark a breaking change")
    .optionsGroup("Amendments:")
    .option("--amend", "Amend the current branch tip")
    .option("--no-edit", "Keep the previous message when amending")
    .optionsGroup("Safety:")
    .option("--no-verify", "Skip pre-commit and commit-msg hooks")
    .option("--allow-base-commit", "Permit a new commit on the base branch")
    .option("--allow-published-amend", "Allow amending a published or uncertain tip")
    .optionsGroup("Output:")
    .option("-n, --dry-run", "Preview the message and selection without committing")
    .option("-v, --verbose", "Show absolute paths and the proposed diff")
    .showHelpAfterError("Run worktree commit --help for usage.")
    .exitOverride((e) => process.exit(e.exitCode === 0 ? 0 : 2))
    .addHelpText(
      "after",
      '\nExamples:\n  worktree commit "Add search"\n  worktree commit fix "Handle empty results"\n  worktree commit -a "Add search"\n  worktree commit -i\n  worktree commit --amend --no-edit',
    );
  const seen = new Set<string>();
  for (const option of cmd.options)
    cmd.on("option:" + option.name(), () => seen.add(option.name()));
  cmd.action(async (_type, _message, opts: Options) => {
    try {
      if (opts.all && opts.staged)
        throw new UsageError(
          "Cannot combine --all and --staged. Choose all changes or staged changes only.",
        );
      if (seen.has("ticket") && seen.has("no-ticket"))
        throw new UsageError("Cannot combine --ticket and --no-ticket.");
      if (opts.interactive && !interactive)
        throw new UsageError("--interactive requires a terminal.");
      if (opts.edit === false) {
        if (!opts.amend) throw new UsageError("--no-edit requires --amend.");
        if (
          cmd.args.length ||
          ["ticket", "no-ticket", "scope", "body", "breaking"].some((key) => seen.has(key))
        )
          throw new UsageError("Cannot combine --no-edit with message options or arguments.");
      }
      if (opts.allowPublishedAmend && !opts.amend)
        throw new UsageError("--allow-published-amend requires --amend.");
      if (opts.allowBaseCommit && opts.amend)
        throw new UsageError("Cannot combine --allow-base-commit and --amend.");
      await commit(cmd.args, opts);
    } catch (e) {
      console.error(
        "✖  " +
          (e instanceof Cancelled
            ? "Commit interrupted."
            : e instanceof Error
              ? e.message
              : String(e)),
      );
      process.exitCode =
        e instanceof Cancelled
          ? 130
          : e instanceof UsageError || e instanceof InvalidConfig
            ? 2
            : process.exitCode || 1;
    }
  });
}

async function commit(args: string[], opts: Options) {
  process.env.GIT_NO_LAZY_FETCH = "1";
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const repo = findRepository();
  if (!repo) throw new Error("Run worktree commit inside a Git working tree.");
  const { root } = repo;
  const { settings } = loadConfiguration(repo, true);
  const state = inspectCommit(repo, settings.baseBranch, opts);
  const { branch, tip, protectedBranch, publication } = state;
  const previous = opts.amend
    ? git(root, ["log", "-1", "--format=%B", tip]).replace(/\n$/, "")
    : undefined;
  console.log(
    "┌  " + (opts.amend ? "Amend commit" : "New commit") + " · " + visible(basename(root)),
  );
  if (opts.dryRun) console.log("◇  Dry run · No changes will be made");
  if (previous !== undefined)
    console.log(
      "◇  Previous commit\n│  " + tip.slice(0, 8) + " · " + visible(previous.split("\n")[0]!),
    );
  if (existsSync(join(state.dir, "index.lock")))
    throw new Error("The Git index is locked. Check for an active Git operation.");
  const snapshot = new Snapshot(root, opts.dryRun);
  try {
    const plan = await planCommit(snapshot, branch, settings, args, opts, previous);
    if (protectedBranch && !opts.allowBaseCommit)
      await permission(
        "You are committing directly to the base branch.",
        "Commit directly to " + branch + "?",
        "Commit",
        "--allow-base-commit",
        opts.dryRun,
      );
    if (publication && !opts.allowPublishedAmend)
      await permission(
        publication + " Updating the remote branch may require a force push.",
        "Amend this commit anyway?",
        "Amend commit",
        "--allow-published-amend",
        opts.dryRun,
      );
    if (opts.dryRun) return;
    await execute(
      repo,
      state,
      snapshot,
      opts,
      plan.selection,
      plan.text === previous ? undefined : plan.text,
    );
  } finally {
    snapshot.close();
  }
}
