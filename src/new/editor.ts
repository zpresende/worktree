import { Declined } from "../prompts/navigation";
import { editors, type Preferences } from "../config/schema";
import { directoryEditor, fallbackOptions } from "../utils/editor";
import { choose } from "../prompts/new";
import { interactive, type Output } from "./output";
import type { resolveConfiguration } from "../config/resolve";
import { UsageError } from "./naming";

export type EditorOptions = {
  editor?: Preferences["editor"];
  dryRun?: boolean;
  verbose?: boolean;
  open?: boolean;
  newWindow?: boolean;
  reuseWindow?: boolean;
  printPath?: boolean;
};
export function explicitOpen(opts: EditorOptions) {
  return !!(opts.open || opts.editor || opts.newWindow || opts.reuseWindow);
}

export async function planEditor(
  opts: EditorOptions,
  config: ReturnType<typeof resolveConfiguration>,
  out: Output,
  mode: "checkout" | "open" | "batch" = "checkout",
) {
  const batch = mode === "batch";
  if (
    mode === "checkout" &&
    !(opts.open ?? (explicitOpen(opts) || (!opts.printPath && config.values.openInEditor)))
  )
    return;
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
  if (!editor && mode !== "checkout" && interactive && installed.length) {
    const choices = installed.map((item) => item.label);
    const choice = await choose("Which editor would you like to use?", [
      ...choices,
      "Show directory",
      "Cancel",
    ]);
    if (choice === "Cancel") throw new Declined();
    if (choice === "Show directory") return;
    id = installed.find((item) => item.label === choice)!.value;
    source = "Selected";
    editor = directoryEditor(id, values.fallbackEditor, action);
  }
  if (!editor) {
    const message = "No editor is available. Configure an editor or supply --editor.";
    if (mode !== "checkout" || explicitOpen(opts)) throw new Error(message);
    out.warn(message);
    return;
  }
  const requested = editor.window;
  const support =
    action === "default" || editor.supportsWindows(!opts.dryRun && mode !== "checkout");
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
        throw new Declined();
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
