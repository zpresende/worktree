import { setupHint } from "./shell-init";
import { Wizard } from "../prompts/wizard";
import { Declined, navigable } from "../prompts/navigation";
import { basename, join } from "node:path";
import * as p from "@clack/prompts";
import { createConfigs, type ConfigFile } from "../config/files";
import { loadConfiguration, warnCommitMappings } from "../config/resolve";
import { commandTrust } from "../config/trust";
import { globalConfig, projectConfig } from "../config/schema";
import { confirmSave, preferences, projectWizard } from "../prompts/setup";
import { displayPath } from "../utils/display-path";
import { configName, findRepository, tracked } from "../utils/git";
import { openConfig } from "../utils/editor";

type Options = { global?: boolean; open: boolean };

export async function setup(options: Options) {
  const repo = options.global ? undefined : findRepository();
  if (!options.global && !repo) throw new Error("Run worktree setup inside a Git repository.");
  const { globalPath, global: saved, projectPath, settings } = loadConfiguration(repo);
  warnCommitMappings(settings);
  if (repo && tracked(repo.root)) {
    console.warn(
      `${projectPath} is already tracked. Local ignore rules cannot hide tracked changes.`,
    );
  }
  const existing = repo ? projectPath : saved && globalPath;
  if (existing) {
    console.log(`Using existing configuration: ${displayPath(existing)}`);
    if (options.open) openConfig(existing, settings.editor, settings.fallbackEditor);
    if (options.global) setupHint();
    return;
  }
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    throw new Error("Run setup in an interactive terminal.");
  }

  p.intro(repo ? "Project setup · " + basename(repo.root) : "Global preferences");
  p.log.info("Esc goes back one step. Ctrl+C cancels setup.");
  const wizard = new Wizard();
  const { files, action } = await wizard.run(async () => {
    const files: ConfigFile[] = [];
    if (repo) {
      const draft = await projectWizard(wizard, repo.root, repo.main, saved);
      if (draft.global) {
        files.push({
          path: globalPath,
          scope: "global",
          settings: globalConfig.parse(draft.global),
        });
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
      files.push({
        path: globalPath,
        scope: "global",
        settings: globalConfig.parse(await preferences(wizard)),
      });
    }

    return { files, action: await navigable(() => confirmSave(files, options.open)) };
  });
  if (action === "cancel") {
    throw new Declined("Cancelled. No changes made.");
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
  if (files.some((file) => file.scope === "global")) setupHint();
  if (action === "saveAndOpen") {
    const effective = files.reduce((prefs, file) => ({ ...prefs, ...file.settings }), settings);
    for (const { path } of files) openConfig(path, effective.editor, effective.fallbackEditor);
  }
}
