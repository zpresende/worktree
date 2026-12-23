import { homedir } from "node:os";
import { join } from "node:path";
import { baseBranches, configName, git, tracked, type Repository } from "../utils/git";
import { hasConfig, InvalidConfig, parseSettings, readSettings } from "./files";
import { defaultDirectory, defaults, type Settings } from "./schema";

export function localConfig(root: string) {
  const local = join(root, configName);
  if (hasConfig(local)) return local;
  if (tracked(root))
    throw new InvalidConfig(
      "Missing tracked configuration at " + local + ". Restore the file before continuing.",
    );
}

function personalConfig(main: string) {
  const path = join(main, configName);
  if (hasConfig(path) && !tracked(main)) return path;
}

// A target's tracked file replaces the personal project file in its entirety.
export function projectAtRevision(main: string, commit: string): Settings {
  const entry = git(main, ["ls-tree", commit, "--", configName]);
  if (entry) {
    const source = commit.slice(0, 8) + ":" + configName;
    if (!entry.startsWith("100"))
      throw new InvalidConfig("Expected a regular config file at " + source);
    return parseSettings(git(main, ["show", commit + ":" + configName]), source, main);
  }
  const fallback = personalConfig(main);
  return fallback ? readSettings(fallback, false, true) : {};
}

// Keep absent files distinct from empty files so setup can offer to create them.
export function loadConfiguration(repo?: Repository, strict = false) {
  const globalPath = join(homedir(), ".config", "worktree", "config.json");
  const global = hasConfig(globalPath) ? readSettings(globalPath, true, strict) : undefined;
  const projectPath =
    repo &&
    (localConfig(repo.root) ?? (repo.root !== repo.main ? personalConfig(repo.main) : undefined));
  const project = projectPath ? readSettings(projectPath, false, strict, repo?.main) : undefined;
  const settings = mergeSettings(global, project);
  return { globalPath, global, projectPath, project, settings };
}

export function mergeSettings(global?: Settings, project?: Settings) {
  return {
    ...defaults,
    ...global,
    ...project,
    commitTypeMap: {
      ...defaults.commitTypeMap,
      ...global?.commitTypeMap,
      ...project?.commitTypeMap,
    },
  };
}

export function warnCommitMappings(settings: ReturnType<typeof mergeSettings>) {
  const invalid = Object.entries(settings.commitTypeMap).filter(
    ([, type]) => !settings.commitTypes.includes(type),
  );
  if (invalid.length)
    console.warn(
      "commitTypeMap targets excluded by commitTypes: " +
        invalid.map(([branch, type]) => branch + " → " + type).join(", ") +
        ". Update commitTypes or override these mappings.",
    );
}

export function resolveConfiguration(repo?: Repository, strict = false) {
  const { globalPath, global, projectPath, project, settings } = loadConfiguration(repo, strict);
  const automatic = repo && !settings.baseBranch ? baseBranches(repo.main) : undefined;
  const values = {
    worktreeDirectory: defaultDirectory,
    noTicketLabel: null,
    postCreateCommands: [],
    postSyncCommands: [],
    ...settings,
    baseBranch: settings.baseBranch ?? automatic?.detected,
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
  return {
    values,
    source,
    localBaseFallback: !!automatic && !automatic.remoteBase,
    globalPath: global && globalPath,
    projectPath,
  };
}
