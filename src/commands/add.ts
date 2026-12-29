import { requireBash } from "../utils/requirements";
import { Back, Declined, navigable } from "../prompts/navigation";
import { reportFailure, prOption } from "../utils/cli";
import type { Command } from "commander";
import { basename } from "node:path";
import { branches, selectBranch, type Branch } from "../add/branches";
import { guard, checkout } from "../add/checkout";
import { github } from "../add/github";
import { prNumber, prUrl, resolveReview, saveReview } from "../add/review";
import { permission, setupPlan } from "../add/setup";
import { version } from "../add/version";
import { editors } from "../config/schema";
import { resolveConfiguration } from "../config/resolve";
import { runCommands } from "../new/commands";
import { explicitOpen, planEditor, type EditorOptions } from "../new/editor";
import { UsageError } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import { choose, commandList } from "../prompts/new";
import { findRepository, git } from "../utils/git";
import { registrations } from "../remove/inspect";
import { captureCheckout, check, recheck } from "../open/checkout";
import { record } from "../open/history";

type Options = EditorOptions & {
  interactive?: boolean;
  remote?: string;
  pr?: string;
  fetch?: boolean;
  update?: boolean;
  setup: boolean;
  install: boolean;
};

export function checkoutRecovery(path: string, out: Output) {
  // A checkout hook or filter can fail before the worktree exists.
  try {
    const repo = findRepository();
    const tree = repo && registrations(repo.main).find((t) => t.path === path);
    if (repo && tree) {
      check(repo, tree);
      return (
        "Worktree preserved. Check git status and finish any remaining setup manually.\n" +
        out.cd(path)
      );
    }
  } catch {
    // Preserve the original failure if the repository cannot be inspected.
  }
  return (
    "Could not verify the checkout at " +
    visible(out.directory(path)) +
    ". Inspect git worktree list and git branch before retrying."
  );
}

export function registerAdd(program: Command) {
  const cmd = program
    .command("add")
    .description("Check out an existing branch or review a GitHub pull request")
    .argument("[target]", "Branch, ticket or GitHub PR URL")
    .optionsGroup("Selection options:")
    .option("-i, --interactive", "Review the plan before proceeding")
    .option("-r, --remote <name>", "Select a configured remote")
    .addOption(prOption("Review a GitHub pull request"))
    .option("--fetch", "Refresh remote data")
    .option("--no-fetch", "Use cached data only")
    .option("-u, --update", "Allow a fast-forward to the selected revision")
    .option("--no-update", "Keep the local revision")
    .optionsGroup("Setup and editor options:")
    .option("--no-setup", "Skip all setup steps")
    .option("--no-install", "Skip automatic dependency installation on PR updates")
    .option("--open", "Open the worktree in the editor")
    .option("--no-open", "Leave the editor closed")
    .option("-e, --editor <editor>", "Choose from " + Object.keys(editors).join(", "))
    .option("--new-window", "Request a new editor window")
    .option("--reuse-window", "Request an existing editor window")
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview using local data only")
    .option("-v, --verbose", "Show absolute paths and detailed output")
    .option("--print-path", "Print only the absolute worktree path on stdout")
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
      reportFailure(cmd.name(), error, {
        out,
        partial: !!changed,
        recovery: changed ? checkoutRecovery(changed, out) : undefined,
      });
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
  const config = resolveConfiguration(repo, true);
  const { values } = config;
  const fetch = opts.fetch ?? values.fetchBeforeCreate;
  if (!fetch) process.env.GIT_NO_LAZY_FETCH = "1";
  let editor = await planEditor(opts, config, out);
  let state = branches(repo);
  if (opts.remote !== undefined && !state.remotes.includes(opts.remote))
    throw new UsageError(
      state.remotes.length
        ? "Unknown remote " +
            visible(opts.remote) +
            ". Choose from " +
            state.remotes.join(", ") +
            "."
        : "No Git remotes are configured. Add a remote or omit --remote to use a local branch.",
    );
  out.line("┌  " + (number ? "Review" : "Add") + " worktree · " + visible(basename(repo.main)));
  if (preview) out.line("◇  Dry run · No changes will be made");
  let guided = !!opts.interactive;
  let selected: Branch | undefined;
  let sources: string[];
  let pr;
  let missing = false;
  let repick: ((previous?: string) => Promise<{ selected: Branch; missing: boolean }>) | undefined;
  const localReview = number ? resolveReview(repo.main, number, request?.url) : undefined;
  if (number) {
    const remote = localReview?.review?.remote;
    if (remote && opts.remote && remote !== opts.remote)
      throw new UsageError("The recorded PR does not match --remote.");
    pr = await github(
      repo.main,
      state.remotes,
      number,
      request?.url,
      { ...opts, remote: remote ?? opts.remote },
      fetch,
      ask,
      out,
    );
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
    repick = result.repick;
    missing = result.missing;
    state = result.state;
    selected = result.selected;
    guided ||= result.guided;
    sources = result.sources;
  }
  // Back can revisit the picker without repeating a fetch. Build and verify
  // a fresh plan for each selection before making any checkout changes.
  for (;;) {
    const branch = localReview?.branch ?? selected!.name;
    const source = selected?.remote ? selected.ref : selected?.upstream || undefined;
    const plan = guard(repo, state, branch, values.worktreeDirectory, source, pr);
    const { tree, path, local, review } = plan;
    if (prepareOpen && tree)
      throw new Error("The checkout already exists. Run worktree open again.");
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
    const showReview = !preview && guided && !current && !result.exit;
    if (showReview) {
      if (setup.length) out.line(commandList(setup));
      try {
        if (
          (await navigable(() =>
            choose("Continue with this worktree?", ["Continue", "Cancel"]),
          )) === "Cancel"
        )
          throw new Declined();
      } catch (error) {
        if (!(error instanceof Back) || !repick) throw error;
        ({ selected, missing } = await repick(selected?.ref));
        continue;
      }
    }
    const requestPermission = () =>
      permission(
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
    let actions;
    try {
      actions = showReview ? await navigable(requestPermission) : await requestPermission();
    } catch (error) {
      if (error instanceof Back && showReview) continue;
      throw error;
    }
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
    const verifySetup = () => {
      if (!actions.commands.length || !creating) return;
      const current = setupPlan(repo, values, tree, commit, opts.install, out);
      if (JSON.stringify(current) !== JSON.stringify(setup))
        throw new Error("Setup commands changed after review. Review the project settings again.");
    };
    if (actions.commands.length)
      requireBash(prepareOpen ? "worktree add --no-setup" : "--no-setup");
    verifySetup();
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
      saveReview(repo.main, branch, path, { ...review, source: pr.source });
    // Capture the verified registration before setup can change the checkout or PR metadata.
    const openCreated = prepareOpen?.(path, branch, commit);
    const targetBeforeSetup = actions.commands.length
      ? captureCheckout(repo, path, branch, commit)
      : undefined;
    verifySetup();
    actions.remember?.();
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
    if (targetBeforeSetup)
      recheck(repo, targetBeforeSetup, "Inspect git status before opening this worktree.");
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
    return;
  }
}
