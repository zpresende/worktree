import { spawnSync } from "node:child_process";

export function requireGit() {
  const result = spawnSync("git", ["--version"], { encoding: "utf8" });
  const version = result.status === 0 && result.stdout.match(/^git version (\d+)\.(\d+)/);
  if (!version)
    throw new Error(
      "Cannot determine the Git version. Install Git 2.45 or later and make sure git is on PATH.",
    );
  const major = Number(version[1]);
  if (major < 2 || (major === 2 && Number(version[2]) < 45))
    throw new Error(
      `Worktree requires Git 2.45 or later. Found ${version[1]}.${version[2]}. Update Git and try again.`,
    );
}

export function hasBash() {
  return !!Bun.which("/bin/bash");
}

export function requireBash(skip = "--no-setup") {
  if (!hasBash())
    throw new Error(
      `Project commands require Bash at /bin/bash. Install Bash or retry with ${skip}.`,
    );
}
