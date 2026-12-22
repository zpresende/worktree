import { homedir } from "node:os";
import { basename, join } from "node:path";
import * as p from "@clack/prompts";
import { createConfigs, hasConfig, readSettings, type ConfigFile } from "../config/files";
import { defaults, globalConfig, projectConfig } from "../config/schema";
import { confirmSave, preferences, projectWizard } from "../prompts/setup";
import { displayPath } from "../utils/display-path";
import { configName, repository, tracked } from "../utils/git";
import { openConfig } from "../utils/editor";

type Options = { global?: boolean; open: boolean };

function existingProject(root: string, main: string) {
  const local = join(root, configName);
  const exists = hasConfig(local);
  if (tracked(root)) {
    if (!exists) throw new Error("Restore the tracked configuration before running setup.");
    console.warn(`${local} is already tracked. Local ignore rules cannot hide tracked changes.`);
  }
  if (exists) return local;
  const fallback = join(main, configName);
  if (root !== main && hasConfig(fallback) && !tracked(main)) return fallback;
}

export async function setup(options: Options) {
  const globalPath = join(homedir(), ".config", "worktree", "config.json");
  const repo = options.global ? undefined : repository();
  const saved = repo && hasConfig(globalPath) ? readSettings(globalPath, true) : undefined;
  const inherited = { ...defaults, ...saved };
  const existing = repo
    ? existingProject(repo.root, repo.main)
    : hasConfig(globalPath) && globalPath;
  if (existing) {
    console.log(`Using existing configuration: ${displayPath(existing)}`);
    const settings = readSettings(existing, !repo);
    if (options.open)
      openConfig(
        existing,
        settings.editor ?? inherited.editor,
        settings.fallbackEditor ?? inherited.fallbackEditor,
      );
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run setup in an interactive terminal.");
  }

  const files: ConfigFile[] = [];
  if (repo) {
    p.intro("Project setup · " + basename(repo.root));
    const draft = await projectWizard(repo.root, repo.main, saved);
    if (draft.global) {
      files.push({ path: globalPath, scope: "global", settings: globalConfig.parse(draft.global) });
    }
    const path = join(draft.personal ? repo.main : repo.root, configName);
    if (draft.personal && tracked(repo.main)) {
      throw new Error(`${path} is already tracked. Cannot create a personal config.`);
    }
    files.push({
      path,
      scope: draft.personal ? "personal" : "shared",
      settings: projectConfig.parse(draft.settings),
    });
  } else {
    p.intro("Global preferences");
    files.push({
      path: globalPath,
      scope: "global",
      settings: globalConfig.parse(await preferences()),
    });
  }

  const action = await confirmSave(files, options.open);
  if (action === "cancel") {
    p.cancel("Cancelled. No changes made.");
    return;
  }
  createConfigs(files);
  p.outro("Setup complete.");
  if (action === "saveAndOpen") {
    const effective = files.reduce((prefs, file) => ({ ...prefs, ...file.settings }), inherited);
    for (const { path } of files) openConfig(path, effective.editor, effective.fallbackEditor);
  }
}
