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

// Keep usable preferences when a manually edited file contains an invalid field.
// Setup must still let the user open that file to repair it.
export class InvalidConfig extends Error {}

export function readSettings(path: string, global: boolean, strict = false): Settings {
  function report(message: string) {
    if (strict) throw new InvalidConfig(message);
    console.warn(message);
  }
  if (!hasConfig(path)) return {};
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch {
    report(`Cannot read JSON from ${displayPath(path)}.`);
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    report(`Invalid settings in ${displayPath(path)}. Expected a JSON object.`);
    return {};
  }
  const schema = global ? globalConfig : projectConfig;
  const settings: Settings = {};
  const warnings: string[] = [];
  let unknown = false;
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
    const result = schema.safeParse({ [key]: value });
    if (result.success) Object.assign(settings, result.data);
    else warnings.push(`"${key}" — ${settingHelp[key as keyof Settings]}`);
  }
  if (warnings.length) {
    const supported = unknown ? `\nSupported keys · ${Object.keys(schema.shape).join(", ")}` : "";
    report(`Invalid settings in ${displayPath(path)}.\n  ${warnings.join("\n  ")}${supported}`);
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
