import type { Preferences } from "../config/schema";
import { directoryEditor, fallbackOptions } from "../utils/editor";
import { UsageError } from "./naming";

export type EditorOptions = {
  editor?: string;
  open?: boolean;
  newWindow?: boolean;
  reuseWindow?: boolean;
  printPath?: boolean;
};
export function explicitOpen(opts: EditorOptions) {
  return !!(opts.open || opts.editor || opts.newWindow || opts.reuseWindow);
}

export function planEditor(opts: EditorOptions, settings: Preferences) {
  const open = opts.open ?? (explicitOpen(opts) || (!opts.printPath && settings.openInEditor));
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
