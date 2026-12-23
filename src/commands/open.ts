import type { Command } from "commander";
import { setImmediate } from "node:timers/promises";
import { prNumber, prUrl } from "../add/review";
import { InvalidConfig } from "../config/files";
import { resolveConfiguration } from "../config/resolve";
import { editors, type Preferences } from "../config/schema";
import { UsageError } from "../new/naming";
import { interactive, Output, visible } from "../new/output";
import { DirectoryError } from "../new/repository";
import { changes, check, recheck, state, type Target } from "../open/checkout";
import { record } from "../open/history";
import { select, type Selection } from "../open/select";
import { choose } from "../prompts/new";
import { Cancelled } from "../prompts/setup";
import { registrations } from "../remove/inspect";
import { directoryEditor, fallbackOptions } from "../utils/editor";
import { findRepository, type Repository } from "../utils/git";
import { add } from "./add";

type Options = Selection & {
  editor?: Preferences["editor"];
  newWindow?: boolean;
  reuseWindow?: boolean;
  verbose?: boolean;
};
type Editor = NonNullable<ReturnType<typeof directoryEditor>>;

export function registerOpen(program: Command) {
  const cmd = program
    .command("open")
    .description("Open existing worktrees in your editor")
    .argument("[targets...]", "Branches, tickets, PR URLs, . for current or - for previous")
    .optionsGroup("Selection options:")
    .option("-m, --multiple", "Select several worktrees interactively")
    .option("-p, --pr <number>", "Open a local GitHub pull request review")
    .option("--main", "Open the main checkout")
    .optionsGroup("Editor options:")
    .option("-e, --editor <editor>", "Choose from " + Object.keys(editors).join(", "))
    .option("--new-window", "Request a new editor window")
    .option("--reuse-window", "Request an existing editor window")
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview what would open")
    .option("-v, --verbose", "Show paths, revisions and editor details")
    .option("--print-path", "Print one absolute directory path and exit")
    .showHelpAfterError("Run worktree open --help for usage.")
    .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
    .addHelpText(
      "after",
      "\nOmit the target to choose a worktree.\n\nExamples:\n  worktree open 1234 -e code --new-window\n  worktree open 1234 5678\n  worktree open -p 456\n  worktree open - --print-path",
    );
  let prCount = 0;
  cmd.on("option:pr", () => prCount++);
  cmd.action(async (args: string[], opts: Options) => {
    const out = new Output(!!opts.printPath, !!opts.verbose);
    let created: string | undefined;
    try {
      if (
        prCount > 1 ||
        [opts.main, opts.multiple, opts.pr !== undefined, args.length > 0].filter(Boolean).length >
          1
      )
        throw new UsageError("Choose only one of --main, --multiple, --pr or positional targets.");
      if (opts.pr !== undefined) prNumber(opts.pr);
      for (const arg of args) {
        if (!arg.trim()) throw new UsageError("Supply a nonempty target.");
        prUrl(arg);
      }
      if (opts.newWindow && opts.reuseWindow)
        throw new UsageError("Cannot combine --new-window and --reuse-window.");
      if (opts.editor !== undefined && !Object.hasOwn(editors, opts.editor))
        throw new UsageError("Choose an editor from " + Object.keys(editors).join(", ") + ".");
      if (
        opts.printPath &&
        (!(opts.main || opts.pr || args.length === 1) ||
          opts.editor ||
          opts.newWindow ||
          opts.reuseWindow)
      )
        throw new UsageError(
          "--print-path requires one explicit target without --multiple, --editor or window flags.",
        );
      await open(args, opts, out, (path) => {
        created = path;
      });
    } catch (error) {
      const invalid = error instanceof UsageError || error instanceof InvalidConfig;
      const interrupted = error instanceof Cancelled;
      const message =
        error instanceof DirectoryError
          ? error.message + " " + visible(error.directory) + ". " + error.advice
          : error instanceof Error
            ? error.message
            : String(error);
      console.error("✗  " + (interrupted ? "Interrupted." : message));
      if (created) console.error("Worktree created. Finish manually.\n" + out.cd(created));
      else if (invalid) console.error("Run worktree open --help for usage.");
      process.exitCode = interrupted ? 130 : created ? 3 : invalid ? 2 : 1;
    }
  });
}

async function editorPlan(
  opts: Options,
  config: ReturnType<typeof resolveConfiguration>,
  batch: boolean,
  out: Output,
) {
  if (batch && opts.reuseWindow)
    throw new UsageError("--reuse-window cannot open several worktrees. Use --new-window.");
  const { values } = config;
  let id = opts.editor ?? values.editor;
  let source = opts.editor ? "--editor" : config.source("editor");
  const installed = fallbackOptions();
  if (id !== "auto" && !installed.some((item) => item.value === id)) {
    if (opts.editor)
      throw new Error(
        editors[id] +
          " is unavailable. Available editors: " +
          ["auto", ...installed.map((item) => item.value)].join(", ") +
          ".",
      );
    out.warn(editors[id] + " is unavailable. Using auto-detection.");
    id = "auto";
  }
  const action =
    batch || opts.newWindow ? "new" : opts.reuseWindow ? "existing" : values.editorWindow;
  let editor = directoryEditor(id, values.fallbackEditor, action);
  if (!editor && interactive && installed.length) {
    const choices = installed.map((item) => item.label);
    const choice = await choose("Which editor would you like to use?", [
      ...choices,
      "Show directory",
      "Cancel",
    ]);
    if (choice === "Cancel") throw new Error("Cancelled.");
    if (choice === "Show directory") return;
    id = installed.find((item) => item.label === choice)!.value;
    source = "Selected";
    editor = directoryEditor(id, values.fallbackEditor, action);
  }
  if (!editor) throw new Error("No editor is available. Configure an editor or supply --editor.");
  const requested = editor.window;
  const support = action === "default" || editor.supportsWindows(!opts.dryRun);
  if (support === undefined) {
    editor = {
      ...editor,
      window:
        (batch ? "Request separate windows" : requested) + " · support unverified until launch",
    };
  } else if (!support && opts.dryRun && batch) {
    editor = {
      ...editor,
      window: "Separate windows are unavailable · using the editor's default requires confirmation",
    };
  } else if (!support) {
    if (batch) {
      out.warn("Separate windows are unavailable. Later launches could replace earlier ones.");
      if (!interactive) throw new Error("Open each worktree separately.");
      if (
        (await choose("How would you like to continue?", ["Use editor's default", "Cancel"])) ===
        "Cancel"
      )
        throw new Error("Cancelled.");
    } else out.warn("Window selection is unavailable. Using the editor's default.");
    editor = directoryEditor(id, values.fallbackEditor, "default")!;
  }
  if (opts.verbose)
    console.error(
      "Editor  " +
        editor.name +
        " · " +
        (editor.source ?? source) +
        "\nWindow  " +
        requested +
        " → " +
        editor.window,
    );
  return editor;
}

function warning(target: Target) {
  if (target.source === "fork") return "This pull request comes from an external repository.";
  if (target.source === "unknown")
    return "The source of this pull request revision cannot be verified locally.";
}
async function approve(target: Target, editor: Editor) {
  const reason = warning(target);
  if (!reason) return;
  console.error(
    "▲  " +
      target.name +
      " · " +
      reason +
      "\n│  Opening it may allow editor extensions to run its code.",
  );
  if (!interactive) throw new Error("Confirmation required. Run worktree open interactively.");
  if (
    (await choose("Open " + target.name + " in " + editor.name + "?", [
      "Cancel",
      "Open in " + editor.name,
    ])) === "Cancel"
  )
    throw new Error("Cancelled.");
}

async function details(repo: Repository, target: Target) {
  const status = [
    ...state(repo, target),
    await changes(target).catch(() => "Status unavailable"),
  ].filter(Boolean);
  console.error(
    target.name +
      "  " +
      target.tree.path +
      "\nRevision  " +
      target.tree.head +
      " · " +
      (status.join(" · ") || "Clean"),
  );
  if (target.review) console.error(target.review.url + " · Source: " + target.source);
}

function launch(
  repo: Repository,
  target: Target,
  editor: Editor,
  env: NodeJS.ProcessEnv,
  out: Output,
) {
  recheck(repo, target);
  const path = target.tree.path;
  const opened = editor.launch(path, env, out.verbose, (message, interrupted) => {
    if (interrupted) throw new Cancelled();
    throw new Error(editor.name + " " + visible(message) + "\n  " + out.cd(path));
  });
  if (!opened) throw new Error("Could not launch " + editor.name + ".");
  record(repo, path);
}

async function open(args: string[], opts: Options, out: Output, changed: (path: string) => void) {
  const start = performance.now();
  const env = { ...process.env };
  process.env.GIT_NO_LAZY_FETCH = "1";
  process.env.GIT_OPTIONAL_LOCKS = "0";
  const repo = findRepository();
  if (!repo) throw new Error("Run worktree open inside a Git repository.");
  const config = resolveConfiguration(repo, true);
  const { targets, create, skipped } = await select(repo, config.values, args, opts);
  if (opts.verbose) for (const target of targets) await details(repo, target);
  if (opts.printPath) {
    recheck(repo, targets[0]!);
    console.log(targets[0]!.tree.path);
    return;
  }
  const total = targets.length + skipped;
  const batch = targets.length > 1;
  let editor;
  try {
    editor = await editorPlan(opts, config, batch, out);
  } catch (error) {
    if ((error as Error).message.startsWith("No editor"))
      for (const t of targets) console.error(out.cd(t.tree.path));
    throw error;
  }
  if (!editor) {
    for (const t of targets) out.line(t.tree.path + "\n" + out.cd(t.tree.path));
    if (create) throw new Error("There is no directory yet. Use worktree add to create one.");
    return;
  }
  if (create) {
    if (env.GIT_NO_LAZY_FETCH === undefined) delete process.env.GIT_NO_LAZY_FETCH;
    else process.env.GIT_NO_LAZY_FETCH = env.GIT_NO_LAZY_FETCH;
    await add(
      create.target,
      { setup: true, install: true, open: false, remote: create.remote, verbose: opts.verbose },
      out,
      changed,
      (path, branch, commit) => {
        const tree = registrations(repo.root).find((t) => t.path === path);
        if (!tree || tree.branch !== branch || tree.head !== commit)
          throw new Error("The new checkout changed. Inspect git worktree list.");
        const target = check(repo, tree);
        const request = prUrl(create.target);
        if (request && target.review?.url !== request.url)
          throw new Error("The new checkout does not match the requested PR.");
        return async (launchEnv) => {
          process.env.GIT_NO_LAZY_FETCH = "1";
          await approve(target, editor);
          launch(repo, target, editor, launchEnv, out);
          out.line("✓  Opened " + target.name + " in " + editor.name);
        };
      },
    );
    return;
  }
  if (opts.dryRun) {
    out.line(
      "◇  Dry run · " +
        total +
        " worktree" +
        (batch ? "s" : "") +
        "\n│  Editor     " +
        editor.name +
        "\n│  Window     " +
        editor.window,
    );
    for (const t of targets) {
      out.line(
        "│  " +
          t.name +
          (warning(t) ? " · " + warning(t) + " Confirmation required." : "") +
          "\n│  " +
          out.directory(t.tree.path),
      );
    }
    out.line("└  No worktrees opened");
    return;
  }
  for (const target of targets) await approve(target, editor);
  // Finish preflight for the entire batch before the first window can open.
  if (batch) for (const target of targets) recheck(repo, target);
  let opened = 0,
    interrupted = false;
  const interrupt = () => {
    interrupted = true;
  };
  process.on("SIGINT", interrupt);
  try {
    for (const target of targets) {
      await setImmediate();
      if (interrupted) break;
      try {
        launch(repo, target, editor, env, out);
        opened++;
        out.line(
          total === 1 ? "✓  Opened " + target.name + " in " + editor.name : "│  ✓ " + target.name,
        );
      } catch (error) {
        if (error instanceof Cancelled) {
          interrupted = true;
          break;
        }
        console.error("✗  " + target.name + " · " + (error as Error).message);
      }
    }
    await setImmediate();
  } finally {
    process.off("SIGINT", interrupt);
  }
  if (total > 1 || interrupted)
    out.line("└  Opened " + opened + " of " + total + " worktrees in " + editor.name);
  if (opts.verbose)
    console.error("Elapsed  " + ((performance.now() - start) / 1000).toFixed(2) + "s");
  if (interrupted) throw new Cancelled();
  if (opened !== total) process.exitCode = opened ? 3 : 1;
}
