import { basename, join } from "node:path";
import * as p from "@clack/prompts";
import { createConfigs, type ConfigFile } from "../config/files";
import { loadConfiguration } from "../config/resolve";
import { commandTrust } from "../config/trust";
import { globalConfig, projectConfig } from "../config/schema";
import { confirmSave, preferences, projectWizard } from "../prompts/setup";
import { displayPath } from "../utils/display-path";
import { configName, findRepository, tracked } from "../utils/git";
import { openConfig } from "../utils/editor";

type Options = { global?: boolean; open: boolean };

export async function setup(options: Options) {
  const repo = options.global ? undefined : findRepository();
  if (!options.global && !repo) throw new Error("Run project setup inside a Git repository.");
  const { globalPath, global: saved, projectPath, settings } = loadConfiguration(repo);
  if (repo && tracked(repo.root)) {
    if (!projectPath) throw new Error("Restore the tracked configuration before running setup.");
    console.warn(
      `${projectPath} is already tracked. Local ignore rules cannot hide tracked changes.`,
    );
  }
  const existing = repo ? projectPath : saved && globalPath;
  if (existing) {
    console.log(`Using existing configuration: ${displayPath(existing)}`);
    if (options.open) openConfig(existing, settings.editor, settings.fallbackEditor);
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
  const personal = files.find((file) => file.scope === "personal");
  if (repo && personal?.settings.postCreateCommands?.length) {
    try {
      commandTrust(repo.main, personal.settings.postCreateCommands).remember();
    } catch {
      p.log.warn("Could not save command approval. Worktree will ask before running commands.");
    }
  }
  p.log.info("Run worktree config to see all settings and where they come from.");
  p.outro("Setup complete.");
  if (action === "saveAndOpen") {
    const effective = files.reduce((prefs, file) => ({ ...prefs, ...file.settings }), settings);
    for (const { path } of files) openConfig(path, effective.editor, effective.fallbackEditor);
  }
}
