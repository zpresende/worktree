import { lstatSync, readdirSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { git } from "./git";
import { visible } from "../new/output";

// Git hooks can export the invoking checkout's index and object database.
// Clear Git's repository-local environment before discovery, including for
// children launched outside the git() helper. Preserve transport and user settings.
export function isolateGitEnvironment() {
  for (const key of [
    "GIT_DIR",
    "GIT_COMMON_DIR",
    "GIT_WORK_TREE",
    "GIT_IMPLICIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_OBJECT_DIRECTORY",
    "GIT_ALTERNATE_OBJECT_DIRECTORIES",
    "GIT_PREFIX",
    "GIT_SHALLOW_FILE",
    "GIT_GRAFT_FILE",
    "GIT_REPLACE_REF_BASE",
    "GIT_NO_REPLACE_OBJECTS",
    "GIT_CONFIG",
    "GIT_CONFIG_PARAMETERS",
    "GIT_CONFIG_COUNT",
  ])
    delete process.env[key];
  for (const key of Object.keys(process.env))
    if (/^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(key)) delete process.env[key];
}

// Lowercase tags denote assume-unchanged. S denotes skip-worktree.
export function checkedIndex(path: string) {
  const index = git(path, ["ls-files", "-v", "--stage", "-z"]);
  for (const entry of index.split("\0")) {
    if (/^[a-zS]/.test(entry))
      throw new Error(
        "Cannot verify " +
          visible(entry.slice(entry.indexOf("\t") + 1)) +
          ". Inspect assume-unchanged or skip-worktree entries with git ls-files -v.",
      );
  }
  return index;
}

function nested(path: string): never {
  throw new Error("Nested Git repository at " + visible(path) + ". Handle it manually.");
}

function exists(path: string) {
  return !!lstatSync(path, { throwIfNoEntry: false });
}

// Git can collapse a whole repository into a single ignored directory.
// Walk real directories only, including generated output, and fail on read errors.
export function checkRemovalContents(root: string) {
  const pending = [root];
  while (pending.length) {
    const dir = pending.pop()!;
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.name.toLowerCase() === ".git") {
        if (dir !== root) nested(relative(root, dir));
      } else if (entry.isDirectory()) pending.push(join(dir, entry.name));
    }
    if (
      dir !== root &&
      entries.some((e) => e.name === "HEAD") &&
      exists(join(dir, "objects")) &&
      exists(join(dir, "refs"))
    )
      nested(relative(root, dir));
  }
}

// Check ancestors even if some files under a nested repository are tracked
// by the outer repository too. Never traverse a symlink.
export function checkIncomingPaths(root: string, paths: string[]) {
  const visited = new Set<string>();
  function visit(dir: string): boolean {
    if (dir === ".") return true;
    if (visited.has(dir)) return true;
    if (!visit(dirname(dir))) return false;
    const path = join(root, dir);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) return false;
    if (
      exists(join(path, ".git")) ||
      (exists(join(path, "HEAD")) && exists(join(path, "objects")) && exists(join(path, "refs")))
    )
      nested(dir);
    visited.add(dir);
    return true;
  }
  for (const file of paths) visit(file);
}
