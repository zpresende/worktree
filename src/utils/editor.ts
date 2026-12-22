import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { editors, type Preferences } from "../config/schema";
import { displayPath } from "./display-path";

type Editor = Preferences["editor"];
type KnownEditor = Exclude<Editor, "auto">;
type Launcher = { command: string[]; name?: string; id?: KnownEditor; cli?: string };

const bundles = {
  zed: "dev.zed.Zed",
  code: "com.microsoft.VSCode",
  cursor: "com.todesktop.230313mzl4w4u92",
  webstorm: "com.jetbrains.WebStorm",
  windsurf: "com.exafunction.windsurf",
} satisfies Record<KnownEditor, string>;
const ids = Object.keys(bundles) as KnownEditor[];

// Look up nonstandard installations (including JetBrains Toolbox) in one call.
function macApplications(): Record<string, string> {
  const script = `
    ObjC.import('AppKit')
    const paths = {}
    for (const id of ${JSON.stringify(Object.values(bundles))}) {
      const url = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier(id)
      if (!url.isNil()) paths[id] = ObjC.unwrap(url.path)
    }
    JSON.stringify(paths)
  `;
  const result = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], {
    encoding: "utf8",
    timeout: 1500,
  });
  return result.status === 0 ? JSON.parse(result.stdout) : {};
}

function appLauncher(id: KnownEditor, registered?: string): Launcher | undefined {
  const app = (id === "code" ? "Visual Studio Code" : editors[id]) + ".app";
  const path = [registered, join("/Applications", app), join(homedir(), "Applications", app)].find(
    (candidate) => candidate && statSync(candidate, { throwIfNoEntry: false })?.isDirectory(),
  );
  if (!path) return;
  const executable = id === "zed" ? "MacOS/cli" : "Resources/app/bin/" + id;
  const cli = Bun.which(join(path, "Contents", executable)) ?? undefined;
  return { command: ["open", "-a", path], name: editors[id], id, cli };
}

function environmentEditor(): Launcher | undefined {
  for (const preferred of [process.env.VISUAL, process.env.EDITOR]) {
    if (!preferred?.trim()) continue;
    // Support quoted paths and flags without evaluating shell expressions.
    const words = preferred.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) ?? [];
    const command = words.map((word) => word.replace(/["']/g, ""));
    const cli = command[0] && Bun.which(command[0]);
    if (!cli || !command[0]) continue;
    const file = basename(command[0]);
    const id = ids.find((key) => key === file);
    return { command, cli, id, name: id ? editors[id] : file };
  }
}

let installations: Map<KnownEditor, Launcher> | undefined;
function installed() {
  if (installations) return installations;
  const mac = process.platform === "darwin";
  const apps = mac ? macApplications() : {};
  const configured = environmentEditor();
  installations = new Map();
  for (const id of ids) {
    const cli = Bun.which(id) ?? (configured?.id === id ? configured.cli : undefined);
    if (cli) {
      installations.set(id, { id, name: editors[id], command: [cli], cli });
    } else if (mac) {
      const launcher = appLauncher(id, apps[bundles[id]]);
      if (launcher) installations.set(id, launcher);
    }
  }
  return installations;
}

function resolveEditor(editor: Editor, fallback?: KnownEditor): Launcher {
  const available = installed();
  if (editor !== "auto") {
    const explicit = available.get(editor);
    if (explicit) return explicit;
    console.warn(`${editors[editor]} is unavailable. Using auto-detection.`);
  }
  const bundle = process.env.__CFBundleIdentifier;
  if (process.platform === "darwin" && bundle) {
    const id = ids.find((key) => bundle.startsWith(bundles[key]));
    if (id)
      return {
        id,
        name: editors[id],
        command: ["open", "-b", bundle],
        cli: available.get(id)?.cli,
      };
  }
  const term = process.env.TERM_PROGRAM?.toLowerCase();
  const terminalEditor = term === "vscode" ? "code" : term === "zed" ? "zed" : undefined;
  if (terminalEditor) {
    const launcher = available.get(terminalEditor);
    if (launcher) return launcher;
  }
  const preferred = environmentEditor();
  if (editor === "auto" && fallback && preferred?.id !== fallback) {
    const launcher = available.get(fallback);
    if (launcher) return launcher;
  }
  if (preferred) return preferred;
  return { command: process.platform === "darwin" ? ["open", "-t"] : ["xdg-open"] };
}

// macOS open -t delegates to the default plain-text editor. Query it without opening a file.
function defaultTextEditor(): string | undefined {
  if (process.platform !== "darwin") return;
  const script = `
    ObjC.import('AppKit')
    $.NSBundle.bundleWithIdentifier('com.apple.UniformTypeIdentifiers').load
    const type = $.NSClassFromString('UTType').typeWithIdentifier('public.plain-text')
    const app = $.NSWorkspace.sharedWorkspace.URLForApplicationToOpenContentType(type)
    ObjC.unwrap(app.URLByDeletingPathExtension.lastPathComponent)
  `;
  const result = spawnSync("/usr/bin/osascript", ["-l", "JavaScript", "-e", script], {
    encoding: "utf8",
    timeout: 1500,
  });
  return result.status === 0 ? result.stdout.trim() || undefined : undefined;
}

export function detectedEditorName(fallback?: KnownEditor) {
  return resolveEditor("auto", fallback).name ?? defaultTextEditor() ?? "System default";
}

export function editorLabel(editor: Editor, fallback?: KnownEditor) {
  if (editor !== "auto") return editors[editor];
  return `${editors.auto} (${detectedEditorName(fallback)})`;
}

export function fallbackOptions() {
  return [...installed().keys()].map((value) => ({ value, label: editors[value] }));
}

export function editorOptions(fallback?: KnownEditor) {
  return [{ value: "auto" as const, label: editorLabel("auto", fallback) }, ...fallbackOptions()];
}

export function suggestedFallback() {
  const detected = resolveEditor("auto").id;
  return detected && installed().has(detected) ? detected : undefined;
}

const windowSupport = new Map<string, boolean>();

export function supportsWindowControl(editor: Editor, fallback?: KnownEditor) {
  const launcher = editor === "auto" ? resolveEditor("auto", fallback) : installed().get(editor);
  if (!launcher?.cli || !launcher.id || launcher.id === "webstorm") return false;
  const { cli, id } = launcher;
  const cached = windowSupport.get(cli);
  if (cached !== undefined) return cached;
  // Only probe the selected, recognized editor. Never run user-provided arguments.
  const result = spawnSync(cli, ["--help"], { encoding: "utf8", timeout: 3000 });
  const flags = id === "zed" ? ["--existing", "--new"] : ["--reuse-window", "--new-window"];
  const tokens = new Set(`${result.stdout} ${result.stderr}`.split(/[\s,]+/));
  const supported = result.status === 0 && flags.every((flag) => tokens.has(flag));
  windowSupport.set(cli, supported);
  return supported;
}

export function openConfig(path: string, editor: Editor, fallback?: KnownEditor) {
  const [command, ...args] = resolveEditor(editor, fallback).command;
  if (!command) throw new Error("Missing editor command");
  const result = spawnSync(command, [...args, path], { stdio: "inherit" });
  if (result.error || result.status !== 0) {
    console.warn(`Could not launch ${command}. Open ${displayPath(path)} manually.`);
  } else {
    console.log(`✓ Opened ${displayPath(path)}`);
  }
}

export function directoryEditor(
  editor: Editor,
  fallback: KnownEditor | undefined,
  window: Preferences["editorWindow"],
) {
  const launcher = resolveEditor(editor, fallback);
  if (!launcher.name) return;
  return {
    name: launcher.name,
    window: {
      default: "Editor's default",
      existing: "Reuse existing window",
      new: "Open a new window",
    }[window],
    launch(path: string, env: NodeJS.ProcessEnv, verbose: boolean) {
      let [cmd, ...args] = launcher.command;
      if (window !== "default") {
        if (launcher.cli && supportsWindowControl(editor, fallback)) {
          if (cmd !== launcher.cli) args = [];
          cmd = launcher.cli;
          const flags =
            launcher.id === "zed" ? ["--new", "--existing"] : ["--new-window", "--reuse-window"];
          args.push(flags[window === "new" ? 0 : 1]!);
        } else console.warn("Window selection is unavailable. Using the editor's default.");
      }
      if (!cmd) return false;
      const result = spawnSync(cmd, [...args, path], {
        env,
        stdio: ["ignore", verbose ? 2 : "ignore", verbose ? 2 : "ignore"],
      });
      return !result.error && result.status === 0;
    },
  };
}
