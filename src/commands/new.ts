import type { Command } from "commander";
import { basename } from "node:path";
import { styleText } from "node:util";
import { InvalidConfig } from "../config/files";
import { resolveConfiguration } from "../config/resolve";
import { editors, baseBranch, type Preferences } from "../config/schema";
import { commandTrust } from "../config/trust";
import { runCommands } from "../new/commands";
import { branchName, UsageError } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import {
  baseCommit,
  conflicts,
  destination,
  DirectoryError,
  inspect,
  registered,
  reserve,
  startingPoint,
} from "../new/repository";
import { approve, choose, collect, commandList, review } from "../prompts/new";
import { Cancelled } from "../prompts/setup";
import { detectCommands } from "../utils/detect";
import { directoryEditor, fallbackOptions } from "../utils/editor";
import { findRepository } from "../utils/git";

type Options = {
  base?: string;
  fromCurrent?: boolean;
  fetch?: boolean;
  allowDuplicateTicket?: boolean;
  commands: boolean;
  editor?: string;
  open?: boolean;
  newWindow?: boolean;
  reuseWindow?: boolean;
  dryRun?: boolean;
  verbose?: boolean;
  printPath?: boolean;
};

export function registerNew(program: Command) {
  const cmd = program
    .command("new")
    .description("Create a branch and check it out in a new worktree")
    .argument("[type]", "Branch type, such as feature or fix")
    .argument("[ticket]", "Ticket number, full ID, no-ticket or no-jira")
    .argument("[title]", "Branch title (quote multiple words)")
    .optionsGroup("Branch options:")
    .option("--base <branch>", "Start from a local or remote branch")
    .option("--from-current", "Start from this checkout's HEAD")
    .option("--fetch", "Fetch the selected remote before creation")
    .option("--no-fetch", "Use cached remote branches")
    .option("--allow-duplicate-ticket", "Allow another branch for the same ticket")
    .optionsGroup("Setup and editor options:")
    .option("--no-commands", "Skip post-creation commands")
    .option("--editor <editor>", "Open with " + Object.keys(editors).join(", "))
    .option("--open", "Open the new worktree in the editor")
    .option("--no-open", "Leave the editor closed")
    .option("--new-window", "Open in a new window")
    .option("--reuse-window", "Reuse an existing window")
    .optionsGroup("Output options:")
    .option("--dry-run", "Preview using only local information")
    .option("--verbose", "Show absolute paths, Git output and command output")
    .option("--print-path", "Print only the absolute worktree path on stdout")
    .showSuggestionAfterError()
    .showHelpAfterError("Run worktree new --help for usage.")
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .addHelpText(
      "after",
      '\nExamples:\n  worktree new\n  worktree new feature ACME-123 "Add search"\n  worktree new fix no-ticket "Fix login" --from-current --dry-run',
    );
  const seen = new Set<string>();
  for (const opt of cmd.options) cmd.on("option:" + opt.name(), () => seen.add(opt.name()));
  cmd.action(async () => {
    const opts = cmd.opts<Options>();
    const out = new Output(!!opts.printPath, !!opts.verbose);
    let created: string | undefined;
    try {
      for (const [a, b] of [
        ["base", "from-current"],
        ["fetch", "no-fetch"],
        ["open", "no-open"],
        ["new-window", "reuse-window"],
        ["no-open", "editor"],
        ["no-open", "new-window"],
        ["no-open", "reuse-window"],
        ["dry-run", "print-path"],
      ] as const) {
        if (seen.has(a) && seen.has(b)) throw new UsageError(`Cannot combine --${a} and --${b}.`);
      }
      if (opts.base !== undefined && !baseBranch.safeParse(opts.base).success)
        throw new UsageError("Supply a valid branch name with --base.");
      if (opts.editor !== undefined && !Object.hasOwn(editors, opts.editor))
        throw new UsageError("Choose an editor from " + Object.keys(editors).join(", ") + ".");
      await create(cmd.args, opts, out, (path) => {
        created = path;
      });
    } catch (error) {
      const interrupted = error instanceof Cancelled;
      const invalid = error instanceof InvalidConfig || error instanceof UsageError;
      let detail = error instanceof Error ? error.message : String(error);
      if (interrupted) detail = "Setup interrupted.";
      if (error instanceof DirectoryError)
        detail = `${error.message} ${visible(out.directory(error.directory))}. ${error.advice}`;
      console.error(styleText("red", "✗") + "  " + detail);
      if (created) {
        console.error(
          "Worktree created with incomplete setup. Finish setup manually.\n" + out.cd(created),
        );
      } else {
        console.error("No worktree was created.");
        if (invalid) console.error("Run worktree new --help for usage.");
      }
      process.exitCode = interrupted ? 130 : created ? 3 : invalid ? 2 : 1;
    }
  });
}

function planEditor(opts: Options, settings: Preferences) {
  const open =
    opts.open ?? (!!opts.editor || opts.newWindow || opts.reuseWindow || settings.openInEditor);
  if (!open) return;
  if (opts.editor && opts.editor !== "auto") {
    const installed = fallbackOptions().map((entry) => entry.value);
    if (!installed.some((id) => id === opts.editor))
      throw new UsageError(
        `${opts.editor} is unavailable. Available editors: ${["auto", ...installed].join(", ")}.`,
      );
  }
  return directoryEditor(
    (opts.editor as Preferences["editor"]) ?? settings.editor,
    settings.fallbackEditor,
    opts.newWindow ? "new" : opts.reuseWindow ? "existing" : settings.editorWindow,
  );
}

async function create(
  args: string[],
  opts: Options,
  out: Output,
  onCreated: (path: string) => void,
) {
  const ask = interactive && !opts.printPath;
  const found = findRepository();
  if (!found) throw new Error("Run worktree new inside a Git repository.");
  const repo = found;
  const { values, source, globalPath, projectPath } = resolveConfiguration(repo, true);
  out.line("┌  New worktree · " + visible(basename(repo.main)));
  if (!globalPath && !projectPath)
    out.line("│  Using built-in defaults. Run worktree setup to configure this project.");
  else if (source("postCreateCommands") === "Default" && detectCommands(repo.root).length)
    out.line("│  Run worktree setup to configure post-creation commands.");
  const editor = planEditor(opts, values);
  const requested = opts.fromCurrent
    ? "HEAD"
    : (opts.base ?? (source("baseBranch") === "Project" ? values.baseBranch : undefined));
  const { details, review: needsReview } = await collect(args, values, ask, requested);
  const fetch = opts.fetch ?? values.fetchBeforeCreate;
  let commands = opts.commands ? values.postCreateCommands : [];
  if (!opts.commands) out.line("│  Skipping post-creation commands (--no-commands).");
  const trust = commandTrust(repo.main, commands);
  const pending = commands.length > 0 && !trust.approved();
  let state = inspect(repo);
  function plan() {
    const { branch, shortened } = branchName(details, values);
    const path = destination(repo, values.worktreeDirectory, branch);
    const base = startingPoint(repo, state, details.base, fetch);
    const description = [
      "Branch     " + branch + (shortened ? " (shortened)" : ""),
      "Base       " + base.name,
      "Directory  " + visible(out.directory(path)),
      base.remote
        ? "Fetch      " +
          (base.fetch ? base.remote : "Disabled for " + base.remote + " (cached refs may be stale)")
        : opts.dryRun
          ? "Fetch      None (local base)"
          : "",
      editor
        ? "Editor     " + editor.name + "\nWindow     " + editor.window
        : opts.dryRun
          ? "Editor     None"
          : "",
      commands.length ? "\nPost-creation commands\n" + commandList(commands) : "",
      opts.dryRun && pending ? "Command approval required before creation." : "",
    ]
      .filter(Boolean)
      .join("\n");
    return { branch, path, base, description };
  }
  let current = plan();
  if (opts.dryRun) out.line("◇  Dry run · No changes will be made\n" + current.description);
  if (needsReview && !opts.dryRun) {
    while (
      !(await review(
        details,
        values,
        current.description,
        [...state.branches.values()],
        current.base.name,
      ))
    ) {
      state = inspect(repo);
      current = plan();
    }
  }
  const { branch, path } = current;
  let { base } = current;
  const accepted = new Set<string>();
  async function checkConflicts() {
    const matches = conflicts(
      repo,
      state,
      branch,
      path,
      details.ticket,
      values.noTicketLabel,
    ).filter((name) => !accepted.has(name));
    if (!matches.length || opts.allowDuplicateTicket) return;
    out.warn(`Other branches reference ${details.ticket}:\n${matches.join("\n")}`);
    if (opts.dryRun) {
      out.line("Confirmation required or use --allow-duplicate-ticket.");
      return;
    }
    if (!ask)
      throw new Error("Use --allow-duplicate-ticket to create another branch for this ticket.");
    if (
      (await choose("Create another branch for this ticket?", [
        "Cancel",
        "Create another branch",
      ])) === "Cancel"
    )
      throw new Error("Cancelled.");
    for (const name of matches) accepted.add(name);
  }
  await checkConflicts();
  if (opts.dryRun) {
    if (base.remote && !base.ref)
      throw new Error(`Cannot verify ${base.name} locally. Fetch ${base.remote} and retry.`);
    baseCommit(base, state);
    return;
  }
  if (!base.fetch && !base.ref) baseCommit(base, state);
  if (pending) {
    if (!ask) throw new Error("Command approval required. Run interactively or use --no-commands.");
    commands = await approve(commands, trust.remember);
  }
  if (base.fetch && base.remote) {
    const remote = base.remote;
    try {
      await out.git(repo.main, ["fetch", "--", remote], "Fetching " + remote, "Fetched " + remote);
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      throw new Error(
        `Could not fetch ${remote}. ${error}${base.ref?.startsWith("refs/remotes/") ? "\nUse --no-fetch to use the cached branch." : ""}`,
      );
    }
    state = inspect(repo);
    const updated = startingPoint(repo, state, details.base, fetch);
    if (needsReview && updated.name !== base.name) {
      out.warn(`The base changed from ${base.name} to ${updated.name}.`);
      if ((await choose("Use the updated base?", ["Cancel", "Use updated base"])) === "Cancel")
        throw new Error("Cancelled.");
    }
    base = updated;
    await checkConflicts();
  } else {
    if (base.remote) out.warn(`Using cached refs for ${base.remote}. They may be stale.`);
    if (ask) {
      state = inspect(repo);
      await checkConflicts();
    }
  }
  const commit = baseCommit(base, state);
  const release = reserve(path);
  try {
    await out.git(
      repo.main,
      ["worktree", "add", "--no-track", "-b", branch, path, commit],
      "Creating branch and worktree",
      "Created branch and worktree",
    );
  } catch (error) {
    // Git can return the post-checkout hook's failure after registering a valid worktree.
    let attached = false;
    try {
      attached = registered(repo, branch, path);
    } catch {
      /* Keep the original Git diagnostic. */
    }
    if (attached) onCreated(path);
    else release();
    throw error;
  }
  onCreated(path);
  const { complete, env } = await runCommands(path, commands, out, ask);
  let opened = false;
  if (editor && (complete || ask)) {
    opened = await out.step(
      "Opening in " + editor.name,
      async () => editor.launch(path, env, out.verbose),
      (ok) => (ok ? "◇  Opened in " + editor.name : "◇  Editor stayed closed"),
    );
    if (!opened) out.warn(`Could not open ${editor.name}. Open the directory manually.`);
  }
  if (complete) out.line(styleText("green", "✓  Worktree ready"));
  else {
    out.warn("Worktree created with incomplete setup. Finish setup manually.\n" + out.cd(path));
    process.exitCode = 3;
  }
  out.line(
    `│  Branch     ${branch}\n│  Base       ${base.name}\n│  Directory  ${visible(out.directory(path))}`,
  );
  if (!opened && complete) out.line("│  " + out.cd(path));
  out.done("Completed");
  if (opts.printPath && complete) console.log(path);
}
