import { requireBash } from "../utils/requirements";
import { Wizard } from "../prompts/wizard";
import { add, checkoutRecovery } from "./add";
import { openExisting } from "./open";
import { reportFailure } from "../utils/cli";
import type { Command } from "commander";
import { basename } from "node:path";
import { styleText } from "node:util";
import { resolveConfiguration, loadConfiguration } from "../config/resolve";
import { editors, baseBranch } from "../config/schema";
import { commandTrust } from "../config/trust";
import { runCommands } from "../new/commands";
import { branchName, UsageError, type Details } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import {
  BranchExists,
  DirectoryError,
  baseCommit,
  conflicts,
  exactBranchTip,
  destination,
  inspect,
  reserve,
  startingPoint,
} from "../new/repository";
import { approve, choose, collect, commandList, editDetails, review } from "../prompts/new";
import { Back, Cancelled, Declined, navigable } from "../prompts/navigation";
import { detectCommands } from "../utils/detect";
import { planEditor, type EditorOptions } from "../new/editor";
import { captureCheckout, check, recheck, type Target } from "../open/checkout";
import { registrations } from "../remove/inspect";
import { findRepository } from "../utils/git";
import { record } from "../open/history";

type Options = EditorOptions & {
  base?: string;
  fromCurrent?: boolean;
  fetch?: boolean;
  allowDuplicateTicket?: boolean;
  setup: boolean;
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
    .option("--no-setup", "Skip post-creation commands")
    .option("-e, --editor <editor>", "Choose from " + Object.keys(editors).join(", "))
    .option("--open", "Open the new worktree in the editor")
    .option("--no-open", "Leave the editor closed")
    .option("--new-window", "Request a new editor window")
    .option("--reuse-window", "Request an existing editor window")
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview using local data only")
    .option("-v, --verbose", "Show absolute paths and detailed output")
    .option("--print-path", "Print only the absolute worktree path on stdout")
    .addHelpText(
      "after",
      '\nExamples:\n  worktree new\n  worktree new feature ACME-123 "Add search"\n  worktree new fix no-ticket "Fix login" --from-current --dry-run',
    );
  const seen = new Set<string>();
  for (const opt of cmd.options) cmd.on("option:" + opt.name(), () => seen.add(opt.name()));
  cmd.action(async () => {
    const opts = cmd.opts<Options>();
    const out = new Output(!!opts.printPath, !!opts.verbose);
    let recovery: string | (() => string) | undefined;
    try {
      for (const [a, b] of [
        ["base", "from-current"],
        ["fetch", "no-fetch"],
        ["open", "no-open"],
        ["new-window", "reuse-window"],
        ["no-open", "editor"],
        ["no-open", "new-window"],
        ["no-open", "reuse-window"],
      ] as const) {
        if (seen.has(a) && seen.has(b)) throw new UsageError(`Cannot combine --${a} and --${b}.`);
      }
      if (
        opts.base !== undefined &&
        opts.base !== "HEAD" &&
        !baseBranch.safeParse(opts.base).success
      )
        throw new UsageError("Supply a valid branch name with --base.");
      if (opts.editor !== undefined && !Object.hasOwn(editors, opts.editor))
        throw new UsageError("Choose an editor from " + Object.keys(editors).join(", ") + ".");
      await create(cmd.args, opts, out, (message) => {
        recovery = message;
      });
    } catch (error) {
      reportFailure(cmd.name(), error, {
        out,
        partial: !!recovery,
        recovery:
          typeof recovery === "function" ? recovery() : (recovery ?? "No worktree was created."),
      });
    }
  });
}

async function create(
  args: string[],
  opts: Options,
  out: Output,
  onPartial: (message: string | (() => string)) => void,
) {
  const ask = interactive && !opts.printPath;
  const found = findRepository();
  if (!found) throw new Error("Run worktree new inside a Git repository.");
  const repo = found;
  const config = resolveConfiguration(repo, true);
  const { values, source, globalPath, projectPath } = config;
  out.line("┌  New worktree · " + visible(basename(repo.main)));
  if (!globalPath && !projectPath)
    out.line("│  Using built-in defaults. Run worktree setup to configure this project.");
  else if (source("postCreateCommands") === "Default" && detectCommands(repo.root).length)
    out.line("│  Run worktree setup to configure post-creation commands.");
  const editor = await planEditor(opts, config, out);
  const requested = opts.fromCurrent
    ? "HEAD"
    : (opts.base ?? (source("baseBranch") === "Project" ? values.baseBranch : undefined));
  const wizard = new Wizard();
  const fetch = opts.fetch ?? values.fetchBeforeCreate;
  let commands = opts.setup ? values.postCreateCommands : [];
  if (!opts.setup) out.line("│  Skipping post-creation commands (--no-setup).");
  const trust = commandTrust(repo.main, commands);
  const pending = commands.length > 0 && !trust.approved();
  let draft: Details | undefined;
  const prepared = await wizard.run(async () => {
    const { details, review: needsReview } = await collect(
      wizard,
      args,
      values,
      ask,
      requested,
      draft,
    );
    draft = details;
    for (;;) {
      // Keep Escape navigation in sync with edits made from the review.
      wizard.revise("type", details.type);
      wizard.revise("title", details.title);
      wizard.revise("ticket", details.ticket);
      const state = inspect(repo);
      const { branch, shortened } = branchName(details, values);
      const path = destination(repo, values.worktreeDirectory, branch);
      const base = startingPoint(repo, state, details.base, fetch);
      const description = [
        "Branch     " + branch + (shortened ? " (shortened)" : ""),
        "Base       " + base.name,
        "Directory  " + visible(out.directory(path)),
        base.remote
          ? "Fetch      " +
            (base.fetch
              ? base.remote
              : "Disabled for " + base.remote + " (cached refs may be stale)")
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
      if (opts.dryRun) out.line("◇  Dry run · No changes will be made\n" + description);
      if (needsReview && !opts.dryRun) {
        const bases = [...state.branches.values()];
        try {
          conflicts(repo, state, branch, path, details.ticket, values.noTicketLabel);
        } catch (error) {
          if (!(error instanceof BranchExists || error instanceof DirectoryError)) throw error;
          out.warn(
            error instanceof DirectoryError
              ? error.message + " " + visible(out.directory(error.directory))
              : error.message,
          );
          const tree = registrations(repo.main).find((t) => t.branch === branch && !t.stale);
          const ref = "refs/heads/" + branch;
          let existing: Target | undefined;
          if (tree && opts.open !== false) {
            try {
              existing = check(repo, tree);
            } catch (problem) {
              out.warn(problem instanceof Error ? problem.message : String(problem));
            }
          }
          const checkout = !tree && error instanceof BranchExists && state.branches.has(ref);
          const action = await navigable(() =>
            choose("How would you like to continue?", [
              "Edit branch details",
              ...(existing
                ? ["Open existing worktree"]
                : checkout
                  ? ["Check out the existing branch"]
                  : []),
              "Cancel",
            ]),
          );
          if (action === "Cancel") throw new Declined();
          if (action === "Open existing worktree" && existing) {
            const target = existing;
            return {
              recover: async () => {
                const launcher = editor ?? (await planEditor(opts, config, out, "open"));
                if (launcher) await openExisting(repo, target, launcher, out);
                else out.line(out.cd(target.tree.path));
              },
            };
          }
          if (action === "Check out the existing branch" && checkout)
            return {
              recover: () =>
                add(
                  ref,
                  { ...opts, fetch: false, update: false, install: false, interactive: true },
                  out,
                  (created) => onPartial(() => checkoutRecovery(created, out)),
                ),
            };
          await editDetails(details, values, bases, base.name);
          continue;
        }
        if (!(await review(details, values, description, bases, base.name))) continue;
      }
      const accepted = new Set<string>();
      async function checkConflicts(snapshot: typeof state) {
        const matches = conflicts(
          repo,
          snapshot,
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
          throw new Declined();
        for (const name of matches) accepted.add(name);
      }
      let remember = false;
      try {
        if (needsReview && !opts.dryRun) await navigable(() => checkConflicts(state));
        else await checkConflicts(state);
        if (!opts.dryRun) {
          if (!base.fetch && !base.ref) baseCommit(base, state);
          if (pending || (commands.length && needsReview)) {
            if (!ask)
              throw new Error("Command approval required. Run interactively or use --no-setup.");
            const invoking = registrations(repo.main).find((tree) => tree.path === repo.root);
            if (!invoking) throw new Error("Cannot identify the invoking checkout.");
            const before = check(repo, invoking);
            const askApproval = () =>
              approve(
                commands,
                () => {
                  remember = true;
                },
                false,
                !pending,
              );
            commands = needsReview ? await navigable(askApproval) : await askApproval();
            recheck(repo, before, "Review the starting branch again.");
            verifyCommands();
          }
        }
      } catch (error) {
        // All decisions are local to this plan. Revisit review before any fetch,
        // command, saved approval or creation, and ask again for the revised plan.
        if (error instanceof Back && needsReview) continue;
        throw error;
      }
      return { details, needsReview, state, branch, path, base, checkConflicts, remember };
    }
  });
  if (prepared.recover) return prepared.recover();
  const { details, needsReview, branch, path, checkConflicts, remember } = prepared;
  let { base, state } = prepared;
  if (opts.dryRun) {
    if (base.remote && !base.ref)
      throw new Error(`Cannot verify ${base.name} locally. Fetch ${base.remote} and retry.`);
    baseCommit(base, state);
    if (opts.printPath) console.log(path);
    return;
  }
  if (commands.length) requireBash();
  const fetched = new Map<string, string>();
  if (base.fetch && base.remote) {
    const remote = base.remote;
    try {
      // A successful fetch can leave a deleted remote branch in the local cache.
      // --verbose includes up-to-date refs in the machine-readable result.
      let report = "";
      await out.git(
        repo.main,
        [
          "fetch",
          "--porcelain",
          "--verbose",
          "--no-prune",
          "--no-recurse-submodules",
          "--",
          remote,
        ],
        "Fetching " + remote,
        "Fetched " + remote,
        {},
        (chunk) => {
          report += chunk;
        },
      );
      for (const line of report.split("\n")) {
        const match = /^. [a-f0-9]+ ([a-f0-9]+) (refs\/remotes\/.+)$/.exec(line);
        if (match) fetched.set(match[2]!, match[1]!);
      }
    } catch (error) {
      if (error instanceof Cancelled) throw error;
      throw new Error(
        `Could not fetch ${remote}. ${error instanceof Error ? error.message : String(error)}${base.ref?.startsWith("refs/remotes/") ? "\nUse --no-fetch to use the cached branch." : ""}`,
      );
    }
    state = inspect(repo);
    const updated = startingPoint(repo, state, details.base, fetch);
    if (needsReview && updated.name !== base.name) {
      out.warn(`The base changed from ${base.name} to ${updated.name}.`);
      if ((await choose("Use the updated base?", ["Cancel", "Use updated base"])) === "Cancel")
        throw new Declined();
    }
    base = updated;
    await checkConflicts(state);
  } else {
    if (base.remote) out.warn(`Using cached refs for ${base.remote}. They may be stale.`);
    if (ask) {
      state = inspect(repo);
      await checkConflicts(state);
    }
  }
  const commit = baseCommit(base, state);
  if (fetch && base.ref?.startsWith("refs/remotes/") && fetched.get(base.ref) !== commit)
    throw new Error(
      "Could not verify " +
        base.name +
        " in the latest fetch. Check the remote branch or explicitly use --no-fetch for cached data.",
    );
  function verifyCommands() {
    if (
      commands.length &&
      JSON.stringify(loadConfiguration(repo, true).settings.postCreateCommands ?? []) !==
        JSON.stringify(values.postCreateCommands)
    )
      throw new Error(
        "The setup commands changed after review. Run worktree new again to review them.",
      );
  }
  verifyCommands();
  const release = reserve(path);
  try {
    await out.git(
      repo.main,
      ["worktree", "add", "--no-track", "-b", branch, path, commit],
      "Creating branch and worktree",
      "Created branch and worktree",
    );
  } catch (error) {
    // A filter can fail after branch creation, and a hook can fail after registration.
    release();
    const tree = registrations(repo.main).find((t) => t.path === path);
    const tip = exactBranchTip(repo.main, branch);
    if (tree && tree.branch === branch && tree.head === commit) {
      onPartial("Worktree created with incomplete setup. Inspect git status.\n" + out.cd(path));
      record(repo, path);
    } else if (tree || tip) {
      onPartial(
        (tip ? "Local branch " + branch + " remains. " : "") +
          "Checkout incomplete. Inspect git worktree list and git branch before retrying.",
      );
    }
    throw error;
  }
  onPartial("Checkout incomplete. Inspect git worktree list and git status before retrying.");
  const target = captureCheckout(repo, path, branch, commit);
  onPartial("Worktree created with incomplete setup. Finish setup manually.\n" + out.cd(path));
  record(repo, path);
  verifyCommands();
  if (remember) trust.remember();
  const { complete, env } = await runCommands(path, commands, out, ask);
  if (commands.length) recheck(repo, target, "Inspect git worktree list and git status.");
  let opened = false;
  if (editor && (complete || ask)) {
    opened = await out.step(
      "Opening in " + editor.name,
      async () => editor.launch(path, env, out.verbose),
      (ok) => (ok ? "◇  Opened in " + editor.name : "◇  Editor stayed closed"),
    );
    if (opened) record(repo, path);
    else out.warn(`Could not open ${editor.name}. Open the directory manually.`);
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
  out.done(complete ? "Completed" : "Worktree created · Setup incomplete");
  if (opts.printPath && complete) console.log(path);
}
