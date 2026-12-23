import { worktreeRoot } from "./directory";
import { labelProblem } from "./tickets";
import {
  closeSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, sep } from "node:path";
import { globalConfig, projectConfig, settingHelp, type Settings } from "./schema";
import { displayPath } from "../utils/display-path";
import { ignoreLocally } from "../utils/git";

export function hasConfig(path: string): boolean {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (stat && !stat.isFile()) throw new InvalidConfig(`Expected a regular config file at ${path}`);
  return !!stat;
}

export class InvalidConfig extends Error {}

export function readSettings(
  path: string,
  global: boolean,
  strict = false,
  main = dirname(path),
): Settings {
  if (!hasConfig(path))
    throw new InvalidConfig(
      "Configuration disappeared at " + displayPath(path) + ". Run the command again.",
    );
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch {
    throw new InvalidConfig("Cannot read configuration from " + displayPath(path) + ".");
  }
  return parseSettings(raw, displayPath(path), main, global, strict);
}

export function parseSettings(
  raw: string,
  source: string,
  main: string,
  global = false,
  strict = true,
): Settings {
  function report(message: string) {
    if (strict) throw new InvalidConfig(message);
    console.warn(message);
  }
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    report(`Cannot read JSON from ${source}.`);
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    report(`Invalid settings in ${source}. Expected a JSON object.`);
    return {};
  }
  const schema = global ? globalConfig : projectConfig;
  const settings: Settings = {};
  const warnings: string[] = [];
  let unknown = false;
  // Recover valid fields for config and setup. Check relationships after all fields
  // are available, regardless of the order in which the user wrote them.
  for (const [key, value] of Object.entries(data)) {
    if (!Object.hasOwn(projectConfig.shape, key)) {
      warnings.push(`${JSON.stringify(key)} — Unknown setting.`);
      unknown = true;
      continue;
    }
    if (!Object.hasOwn(schema.shape, key)) {
      warnings.push(`"${key}" — Set this in .worktree.json for each project.`);
      continue;
    }
    const field = key as keyof Settings;
    const result = projectConfig.shape[field].safeParse(value);
    if (result.success) Object.assign(settings, { [field]: result.data });
    else warnings.push(`"${key}" — ${settingHelp[field]}`);
  }
  const problem = labelProblem(settings.noTicketLabel, settings.ticketPrefix);
  if (problem) {
    warnings.push('"noTicketLabel" — ' + problem);
    delete settings.noTicketLabel;
  }
  if (settings.worktreeDirectory) {
    try {
      worktreeRoot(main, settings.worktreeDirectory);
    } catch (error) {
      warnings.push(
        '"worktreeDirectory" — ' + (error instanceof Error ? error.message : String(error)),
      );
      delete settings.worktreeDirectory;
    }
  }
  if (warnings.length) {
    const supported = unknown ? `\nSupported keys · ${Object.keys(schema.shape).join(", ")}` : "";
    report(`Invalid settings in ${source}.\n  ${warnings.join("\n  ")}${supported}`);
  }
  return settings;
}

export type ConfigFile = {
  path: string;
  settings: Settings;
  scope: "global" | "personal" | "shared";
};

export function createConfigs(files: ConfigFile[]) {
  const created: { path: string; dev: number; ino: number }[] = [];
  const directories: string[] = [];
  try {
    for (const { path, settings, scope } of files) {
      const parent = dirname(path);
      const first = mkdirSync(parent, { recursive: true });
      if (first) {
        for (let dir = parent; dir.startsWith(first + sep); dir = dirname(dir)) {
          directories.push(dir);
        }
        directories.push(first);
      }
      const fd = openSync(path, "wx", scope === "personal" ? 0o600 : 0o666);
      try {
        const { dev, ino } = fstatSync(fd);
        created.push({ path, dev, ino });
        writeFileSync(fd, JSON.stringify(settings, null, 2) + "\n");
      } finally {
        closeSync(fd);
      }
    }
    // Update Git last so a failed config write cannot leave an ignore rule behind.
    const personal = files.find((file) => file.scope === "personal");
    if (personal) ignoreLocally(dirname(personal.path));
  } catch (error) {
    const failed: string[] = [];
    for (const { path, dev, ino } of created.reverse()) {
      try {
        const current = lstatSync(path, { throwIfNoEntry: false });
        if (current?.dev === dev && current.ino === ino) unlinkSync(path);
      } catch {
        failed.push(path);
      }
    }
    for (const dir of directories) {
      try {
        rmdirSync(dir);
      } catch {
        // A directory that acquired other files must be left alone.
      }
    }
    if (failed.length)
      throw new Error(`${error}. Could not remove ${failed.join(", ")}`, { cause: error });
    throw error;
  }
}
