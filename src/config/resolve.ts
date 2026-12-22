import { homedir } from "node:os";
import { join } from "node:path";
import { baseBranches, configName, tracked, type Repository } from "../utils/git";
import { hasConfig, readSettings } from "./files";
import { defaultDirectory, defaults, type Settings } from "./schema";

function findProjectConfig({ root, main }: Repository) {
  const local = join(root, configName);
  if (hasConfig(local)) return local;
  if (root === main || tracked(root)) return;
  // Only personal configurations are shared across linked worktrees.
  const fallback = join(main, configName);
  if (hasConfig(fallback) && !tracked(main)) return fallback;
}

// Keep absent files distinct from empty files so setup can offer to create them.
export function loadConfiguration(repo?: Repository, strict = false) {
  const globalPath = join(homedir(), ".config", "worktree", "config.json");
  const global = hasConfig(globalPath) ? readSettings(globalPath, true, strict) : undefined;
  const projectPath = repo && findProjectConfig(repo);
  const project = projectPath ? readSettings(projectPath, false, strict) : undefined;
  const settings = {
    ...defaults,
    ...global,
    ...project,
    commitTypeMap: {
      ...defaults.commitTypeMap,
      ...global?.commitTypeMap,
      ...project?.commitTypeMap,
    },
  };
  return { globalPath, global, projectPath, project, settings };
}

export function resolveConfiguration(repo?: Repository, strict = false) {
  const { globalPath, global, projectPath, project, settings } = loadConfiguration(repo, strict);
  const values = {
    worktreeDirectory: defaultDirectory,
    noTicketLabel: null,
    postCreateCommands: [],
    postSyncCommands: [],
    ...settings,
    baseBranch: settings.baseBranch ?? (repo && baseBranches(repo.main).detected),
  };
  function source(key: keyof Settings, mapping?: string) {
    if (mapping !== undefined) {
      if (Object.hasOwn(project?.commitTypeMap ?? {}, mapping)) return "Project";
      if (Object.hasOwn(global?.commitTypeMap ?? {}, mapping)) return "Global";
      return "Default";
    }
    if (project && Object.hasOwn(project, key)) return "Project";
    if (global && Object.hasOwn(global, key)) return "Global";
    if (key === "baseBranch" && repo) return "Detected";
    return "Default";
  }
  return { values, source, globalPath: global && globalPath, projectPath };
}
