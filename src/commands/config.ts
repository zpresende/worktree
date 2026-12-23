import { basename } from "node:path";
import { styleText } from "node:util";
import { resolveConfiguration, warnCommitMappings } from "../config/resolve";
import { globalConfig, type Settings } from "../config/schema";
import { displayPath } from "../utils/display-path";
import { detectedEditorName, fallbackOptions } from "../utils/editor";
import { findRepository } from "../utils/git";

const groups = {
  Editor: ["editor", "fallbackEditor", "openInEditor", "editorWindow"],
  "Branch naming": ["branchTypes", "ticketPrefix", "noTicketLabel", "maxSlugLength"],
  Commits: ["commitTypes", "commitTypeMap", "commitTicketPosition", "maxCommitSubjectLength"],
  Worktrees: ["baseBranch", "worktreeDirectory"],
  "Worktree creation": ["fetchBeforeCreate", "postCreateCommands"],
  Synchronization: [
    "syncStrategy",
    "autoResolveLockfiles",
    "installDependenciesOnSync",
    "postSyncCommands",
  ],
} satisfies Record<string, (keyof Settings)[]>;

function printable(value: string) {
  // A repository can supply both paths and values. Keep control characters out of the terminal.
  return JSON.stringify(value).slice(1, -1);
}

function formatValue(key: keyof Settings, settings: Settings): string {
  const value = settings[key];
  if (key === "editor") {
    if (value === "auto") return `auto (${detectedEditorName(settings.fallbackEditor)})`;
    if (!fallbackOptions().some((editor) => editor.value === value))
      return `${value} (unavailable, auto: ${detectedEditorName(settings.fallbackEditor)})`;
  }
  if (value === null) return key === "maxCommitSubjectLength" ? "Disabled" : "Not set";
  if (value === undefined) return key === "baseBranch" ? "Auto-detect" : "Not set";
  if (Array.isArray(value)) {
    if (key === "postCreateCommands" || key === "postSyncCommands")
      return `${value.length} ${value.length === 1 ? "command" : "commands"}`;
    return value.join(", ");
  }
  return String(value);
}

export function config(options: { global?: boolean }) {
  const repo = options.global ? undefined : findRepository();
  const { values, source, globalPath, projectPath, localBaseFallback } = resolveConfiguration(repo);
  warnCommitMappings(values);
  const title = repo ? basename(repo.root) : options.global ? "Global" : "Outside a Git repository";
  const sections = Object.entries(groups)
    .map(([label, keys]) => ({
      label,
      rows: keys
        .filter((key) => !options.global || Object.hasOwn(globalConfig.shape, key))
        .flatMap((key) =>
          key === "commitTypeMap"
            ? Object.entries(values.commitTypeMap).map(([branch, type], i) => ({
                key: i ? "" : key,
                text: branch + " → " + type,
                source: source(key, branch),
              }))
            : [{ key, text: printable(formatValue(key, values)), source: source(key) }],
        ),
    }))
    .filter(({ rows }) => rows.length);

  const rows = sections.flatMap((section) => section.rows);
  const keyWidth = Math.max(...rows.map((row) => row.key.length));
  const columns = process.stdout.columns || 80;
  const sourceWidth = Math.max(...rows.map((row) => row.source.length));
  const available = columns - keyWidth - sourceWidth - 7;
  const width = Math.min(available, Math.max(...rows.map((row) => Bun.stringWidth(row.text))));
  const lines = [styleText("bold", `┌  Configuration · ${printable(title)}`), "│"];
  if (globalPath || projectPath) {
    if (globalPath) lines.push(`│  Global   ${printable(displayPath(globalPath))}`);
    if (projectPath) lines.push(`│  Project  ${printable(displayPath(projectPath))}`);
  } else {
    const status = repo ? "No configuration files found." : "No global configuration found.";
    const hint = repo
      ? "Run worktree setup to configure this project."
      : "Run worktree setup --global to set your global preferences.";
    const wrap = (text: string) =>
      Bun.wrapAnsi(text, Math.max(1, columns - 3)).replaceAll("\n", "\n│  ");
    lines.push(
      `${styleText("yellow", "▲")}  ${wrap(status + " Using built-in defaults.")}`,
      "│",
      `${styleText("cyan", "●")}  ${wrap(hint)}`,
    );
  }
  for (const section of sections) {
    lines.push("│", `◇  ${styleText("bold", section.label)}`);
    for (const { key, text, source } of section.rows) {
      if (available < 14) {
        lines.push(`│  ${key} ${styleText("dim", `(${source})`)}`);
        for (const line of Bun.wrapAnsi(text, Math.max(1, columns - 5), { hard: true }).split("\n"))
          lines.push(`│    ${line}`);
        continue;
      }
      const parts = Bun.wrapAnsi(text, width, { hard: true }).split("\n");
      for (const [index, part] of parts.entries()) {
        const name = index === 0 ? key : "";
        const suffix =
          index === 0
            ? " ".repeat(width - Bun.stringWidth(part) + 2) + styleText("dim", source)
            : "";
        lines.push(`│  ${name.padEnd(keyWidth)}  ${part}${suffix}`);
      }
    }
  }
  if (localBaseFallback)
    lines.push(
      "│",
      "│  Local fallback for new and remove only.",
      "│  Set baseBranch for sync and commit protection.",
    );
  lines.push("└");
  console.log(lines.join("\n"));
}
