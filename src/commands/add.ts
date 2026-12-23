import type { Command } from "commander";
import { basename } from "node:path";
import { branches, selectBranch, type Branch } from "../add/branches";
import { guard, checkout } from "../add/checkout";
import { github } from "../add/github";
import { prNumber, prUrl, saveReview } from "../add/review";
import { permission, setupPlan } from "../add/setup";
import { version } from "../add/version";
import { InvalidConfig } from "../config/files";
import { editors } from "../config/schema";
import { resolveConfiguration } from "../config/resolve";
import { runCommands } from "../new/commands";
import { explicitOpen, planEditor, type EditorOptions } from "../new/editor";
import { UsageError } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import { DirectoryError } from "../new/repository";
import { choose, commandList } from "../prompts/new";
import { Cancelled } from "../prompts/setup";
import { findRepository, git } from "../utils/git";
import { record } from "../open/history";

type Options = EditorOptions & {
  interactive?: boolean;
  remote?: string;
  pr?: string;
  fetch?: boolean;
  update?: boolean;
  setup: boolean;
  install: boolean;
  dryRun?: boolean;
  verbose?: boolean;
};

export function registerAdd(program: Command) {
  const cmd = program
    .command("add")
    .description("Check out an existing branch or review a GitHub pull request")
    .argument("[target]", "Branch, ticket or GitHub PR URL")
    .optionsGroup("Selection options:")
    .option("-i, --interactive", "Review the plan before proceeding")
    .option("-r, --remote <name>", "Select a configured remote")
    .option("-p, --pr <number>", "Review a GitHub pull request")
    .option("--fetch", "Refresh remote data")
    .option("--no-fetch", "Use cached data only")
    .option("-u, --update", "Allow a fast-forward to the selected revision")
    .option("--no-update", "Keep the local revision")
    .optionsGroup("Setup and editor options:")
    .option("--no-setup", "Skip all setup steps")
    .option("--no-install", "Skip automatic dependency installation on PR updates")
    .option("--open", "Open the worktree in the editor")
    .option("--no-open", "Leave the editor closed")
    .option("-e, --editor <editor>", "Open with " + Object.keys(editors).join(", "))
    .option("--new-window", "Open in a new window")
    .option("--reuse-window", "Reuse an existing window")
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview using local data only")
    .option("-v, --verbose", "Show absolute paths and detailed output")
    .option("--print-path", "Print only the absolute worktree path on stdout")
    .showHelpAfterError("Run worktree add --help for usage.")
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .addHelpText(
      "after",
      "\nExamples:\n  worktree add\n  worktree add origin/feature/search\n  worktree add -p 456\n  worktree add https://github.com/acme/shop/pull/456",
    );
  const seen = new Set<string>();
  for (const opt of cmd.options) cmd.on("option:" + opt.name(), () => seen.add(opt.name()));
  cmd.action(async (target: string | undefined, opts: Options) => {
    const out = new Output(!!opts.printPath, !!opts.verbose);
    let changed: string | undefined;
    try {
      for (const [a, b] of [
        ["fetch", "no-fetch"],
        ["update", "no-update"],
        ["open", "no-open"],
        ["new-window", "reuse-window"],
        ["no-open", "editor"],
        ["no-open", "reuse-window"],
        ["no-open", "new-window"],
        ["interactive", "print-path"],
      ] as const) {
        if (seen.has(a) && seen.has(b))
          throw new UsageError("Cannot combine --" + a + " and --" + b + ".");
      }
      if (target !== undefined && (!target.trim() || opts.pr !== undefined))
        throw new UsageError("Supply one target or --pr <number>.");
      if (opts.editor !== undefined && !Object.hasOwn(editors, opts.editor))
        throw new UsageError("Choose an editor from " + Object.keys(editors).join(", ") + ".");
      if (opts.interactive && !interactive)
        throw new UsageError("--interactive requires a terminal.");
      await add(target, opts, out, (path) => {
        changed = path;
      });
    } catch (error) {
      const invalid = error instanceof UsageError || error instanceof InvalidConfig;
      const interrupted = error instanceof Cancelled;
      const message =
        error instanceof DirectoryError
          ? error.message + " " + error.directory + ". " + error.advice
          : error instanceof Error
            ? error.message
            : String(error);
      console.error("✗  " + (interrupted ? "Interrupted." : message));
      if (changed)
        console.error(
          "Incomplete checkout or setup. Inspect git worktree list and finish manually.\n" +
            out.cd(changed),
        );
      else if (invalid) console.error("Run worktree add --help for usage.");
      process.exitCode = interrupted ? 130 : changed ? 3 : invalid ? 2 : 1;
    }
  });
}

export async function add(
  target: string | undefined,
  opts: Options,
  out: Output,
  changed: (path: string) => void,
  prepareOpen?: (
    path: string,
    branch: string,
    commit: string,
  ) => (env: NodeJS.ProcessEnv) => Promise<void>,
) {
  const request = target ? prUrl(target) : undefined;
  const number = opts.pr !== undefined ? prNumber(opts.pr) : request?.number;
  const ask = interactive && !opts.printPath;
  const preview = !!opts.dryRun;
  if (preview || opts.fetch === false) process.env.GIT_NO_LAZY_FETCH = "1";
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const repo = findRepository();
  if (!repo) throw new Error("Run worktree add inside a Git repository.");
  const { values } = resolveConfiguration(repo, true);
  const fetch = opts.fetch ?? values.fetchBeforeCreate;
  if (!fetch) process.env.GIT_NO_LAZY_FETCH = "1";
  let editor = planEditor(opts, values);
  let state = branches(repo);
  if (opts.remote !== undefined && !state.remotes.includes(opts.remote))
    throw new UsageError("Unknown --remote. Choose from " + state.remotes.join(", ") + ".");
  out.line("┌  " + (number ? "Review" : "Add") + " worktree · " + visible(basename(repo.main)));
  if (preview) out.line("◇  Dry run · No changes will be made");
  let guided = !!opts.interactive;
  let selected: Branch | undefined;
  let sources: string[];
  let pr;
  let missing = false;
  if (number) {
    pr = await github(repo.main, state.remotes, number, request?.url, opts, fetch, ask, out);
    sources = [pr.remote];
  } else {
    const result = await selectBranch(
      repo,
      target,
      opts,
      values,
      fetch,
      ask,
      out,
      state,
      prepareOpen ? "confirmed" : "match",
    );
    missing = result.missing;
    state = result.state;
    selected = result.selected;
    guided ||= result.guided;
    sources = result.sources;
  }
  const branch = pr ? "pr/" + number : selected!.name;
  const source = selected?.remote ? selected.ref : selected?.upstream || undefined;
  const plan = guard(repo, state, branch, values.worktreeDirectory, source, pr);
  const { tree, path, local, review } = plan;
  if (prepareOpen && tree) throw new Error("The checkout already exists. Run worktree open again.");
  if (
    pr &&
    (local || review) &&
    (!local || !review || review.url !== pr.url || review.remote !== pr.remote || local.upstream)
  )
    throw new Error("Cannot use " + branch + ". The local branch does not match this PR review.");
  if (!pr && review && (!local || local.upstream))
    throw new Error(
      "Unexpected branch or tracking settings for review " +
        branch +
        ". Inspect local Git settings.",
    );
  const current = tree?.path === repo.root;
  const existing = !!tree && (!pr || current);
  const origin = pr ? (pr.external ? "external" : "internal") : review ? "external" : "ordinary";
  const explicit = explicitOpen(opts);
  const result = existing
    ? { commit: local!.head }
    : await version(
        repo.main,
        plan,
        missing ? undefined : (pr?.head ?? plan.source?.head),
        opts.update,
        ask,
        preview,
        out,
        origin !== "external" ? editor?.name : undefined,
      );
  const commit = result.commit ?? "";
  // Metadata for the newest PR revision cannot verify an older local checkout.
  const mode = pr && pr.head !== commit ? "external" : origin;
  const updating = !!tree && commit !== tree.head;
  const creating = !tree;
  const setup =
    !!commit && opts.setup && (creating || updating)
      ? setupPlan(repo, values, tree, commit, opts.install, out)
      : [];
  if (current || result.exit) editor = undefined;
  if (!pr && review)
    out.warn(
      "Recorded review. Verify this revision before running commands or opening the editor.",
    );
  out.line("│  Branch     " + branch);
  if (pr) out.line("│  Source     " + pr.url);
  else if (source) out.line("│  Tracks     " + source.replace(/^refs\/remotes\//, ""));
  out.line(commit ? "│  Revision   " + commit.slice(0, 10) : "│  Revision pending fetch");
  out.line("│  Directory  " + visible(out.directory(path)));
  if (current)
    out.line(
      "│  Current checkout." + (pr ? " Run from another checkout to update this review." : ""),
    );
  else if (tree && !updating) out.line("│  Already checked out.");
  if (preview) {
    out.line("│  Fetch      " + (fetch ? sources.join(", ") || "None" : "Disabled"));
    if (result.pending) out.line("│  Update requires confirmation.");
  }
  if (editor && (preview || guided))
    out.line(
      "│  Editor     " +
        editor.name +
        (mode === "external" && !explicit ? " (requires approval)" : "") +
        "\n│  Window     " +
        editor.window,
    );
  if (!preview && guided && !current && !result.exit) {
    if (setup.length) out.line(commandList(setup));
    if ((await choose("Continue with this worktree?", ["Continue", "Cancel"])) === "Cancel")
      throw new Error("Cancelled.");
  }
  const actions = await permission(
    repo.main,
    setup,
    out,
    ask,
    preview,
    guided,
    mode,
    explicit || result.open ? undefined : editor?.name,
    updating,
  );
  if (preview) {
    if (opts.printPath) console.log(path);
    return;
  }
  if (!actions.open && !explicit && !result.open) editor = undefined;
  if (tree && editor && !explicit && !result.open && mode !== "external") {
    if (
      !ask ||
      (await choose("Open this worktree?", ["Open in " + editor.name, "Exit"])) === "Exit"
    )
      editor = undefined;
  }
  if (creating || updating) {
    if (!commit) throw new Error("Missing revision.");
    await checkout(repo, plan, branch, commit, out, () => changed(path), pr);
  } else plan.check();
  if (git(path, ["rev-parse", "HEAD"]) !== commit)
    throw new Error("Revision changed. Review the worktree again.");
  // A fresh lookup can verify an older review without changing the checkout.
  if (
    pr &&
    review &&
    review.head === commit &&
    pr.head === commit &&
    pr.source !== "unknown" &&
    pr.source !== review.source
  )
    saveReview(repo.main, branch, { ...review, source: pr.source });
  // Capture the verified registration before setup can change the checkout or PR metadata.
  const openCreated = prepareOpen?.(path, branch, commit);
  const { complete, env } = await runCommands(
    path,
    actions.commands,
    out,
    ask,
    updating
      ? { title: "Dependency installation", prerequisites: actions.commands.length }
      : undefined,
  );
  if (!complete) {
    process.exitCode = 3;
    out.warn("Incomplete setup. Finish the remaining steps manually.\n" + out.cd(path));
    if (
      editor &&
      (!ask ||
        (await choose("Open despite incomplete setup?", [
          "Keep closed",
          "Open in " + editor.name,
        ])) === "Keep closed")
    )
      editor = undefined;
  }
  let opened = false;
  if (editor) {
    const launcher = editor;
    opened = await out.step(
      "Opening in " + launcher.name,
      async () => launcher.launch(path, env, out.verbose),
      (ok) => (ok ? "◇  Opened in " + launcher.name : "◇  Editor stayed closed"),
    );
    if (opened) record(repo, path);
    else out.warn("Could not open " + launcher.name + ". Open the directory manually.");
  }
  if (
    openCreated &&
    (complete ||
      (await choose("Open despite incomplete setup?", ["Keep closed", "Open in editor"])) ===
        "Open in editor")
  ) {
    await openCreated(env);
    opened = true;
  }
  if (!opened && !current) out.line("│  " + out.cd(path));
  if (complete) {
    out.done("Worktree ready");
    if (opts.printPath) console.log(path);
  }
}
