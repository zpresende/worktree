import {
  appendFileSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  truncateSync,
  unlinkSync,
} from "node:fs";
import { dirname } from "node:path";
import { spawnSync } from "node:child_process";

export const configName = ".worktree.json";

// One CLI invocation runs one command. Read each checkout's effective config
// separately, including worktree-specific settings and conditional includes.
let preview: Map<string, ReturnType<typeof filterOverrides>> | undefined;

export function beginPreview() {
  process.env.GIT_NO_LAZY_FETCH = "1";
  process.env.GIT_OPTIONAL_LOCKS = "0";
  preview = new Map();
}

export function git(cwd: string, args: string[], allowMissing = false) {
  if (preview) args = [...previewFilters(cwd).args, ...args];
  return runGit(cwd, args, allowMissing);
}

function runGit(cwd: string, args: string[], allowMissing = false) {
  const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (allowMissing && result.status === 1) return "";
  if (result.status !== 0) throw new Error(result.stderr.trim() || `git ${args[0]} failed`);
  return result.stdout.replace(/\n$/, "");
}

// A nested Git status would run with the submodule's own filter configuration.
// Check gitlink revisions in previews and leave nested changes to real preflight.
export function checkoutStatus(path: string, untracked: "no" | "all") {
  return git(path, [
    "status",
    "--porcelain",
    "--untracked-files=" + untracked,
    preview ? "--ignore-submodules=dirty" : "--ignore-submodules=none",
  ]);
}

export type Repository = { root: string; main: string };

export function findRepository(): Repository | undefined {
  const result = spawnSync("git", ["rev-parse", "--show-toplevel"], {
    encoding: "utf8",
    env: { ...process.env, LC_ALL: "C" },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (result.stderr.startsWith("fatal: not a git repository")) return;
    throw new Error(result.stderr.trim() || "Could not locate the Git repository.");
  }
  const root = result.stdout.replace(/\n$/, "");
  // Git lists the main checkout first. NUL separators also support spaces in paths.
  const [record] = git(root, ["worktree", "list", "--porcelain", "-z"]).split("\0\0");
  if (!record?.startsWith("worktree ") || record.split("\0").includes("bare")) {
    throw new Error("Project settings require a non-bare main checkout.");
  }
  const main = record.slice("worktree ".length, record.indexOf("\0"));
  return { root, main };
}

export function baseBranches(root: string) {
  const refs = git(root, [
    "for-each-ref",
    "--format=%(refname)%09%(refname:short)%09%(symref)",
    "refs/heads",
    "refs/remotes",
  ]);
  // Match by full ref so Git can disambiguate short names that collide with tags or branches.
  const branches = new Map<string, string>();
  let originHead = "";
  for (const line of refs.split("\n")) {
    const [ref, name, target] = line.split("\t");
    if (ref === "refs/remotes/origin/HEAD") originHead = target ?? "";
    if (ref && name && !target) branches.set(ref, name);
  }
  const remoteBase =
    branches.get(originHead) ??
    branches.get("refs/remotes/origin/develop") ??
    branches.get("refs/remotes/origin/main") ??
    branches.get("refs/remotes/origin/master");
  const detected =
    remoteBase ?? (git(root, ["symbolic-ref", "--short", "-q", "HEAD"], true) || "HEAD");
  const alternatives = [...branches.values()].filter((name) => name !== detected);
  return { detected, remoteBase, alternatives, branches };
}

export function tracked(root: string) {
  return !!git(root, ["ls-files", "--", configName]);
}

export function ignored(root: string) {
  return !!git(root, ["check-ignore", "--", configName], true);
}

export function ignoreLocally(root: string) {
  if (tracked(root)) throw new Error(`${configName} is already tracked. Cannot ignore it locally.`);
  if (ignored(root)) return;
  const path = git(root, ["rev-parse", "--path-format=absolute", "--git-path", "info/exclude"]);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (
    (stat && !stat.isFile()) ||
    lstatSync(dirname(path), { throwIfNoEntry: false })?.isSymbolicLink()
  ) {
    throw new Error(`Refusing to edit a symlink or special file at ${path}`);
  }
  const before = stat ? readFileSync(path) : Buffer.alloc(0);
  const pattern = "/" + configName;
  const conflict = new Error(
    `Git rules prevent ignoring ${configName}. Check the repository rules.`,
  );
  if (before.toString().split(/\r?\n/).includes(pattern)) throw conflict;
  const separator = before.length && before.at(-1) !== 10 ? "\n" : "";
  const addition = Buffer.from(`${separator}# Worktree CLI\n${pattern}\n`);
  mkdirSync(dirname(path), { recursive: true });
  appendFileSync(path, addition);
  try {
    if (!ignored(root)) throw conflict;
  } catch (error) {
    // A higher-priority .gitignore may negate the rule. Undo only our own addition.
    if (readFileSync(path).equals(Buffer.concat([before, addition]))) {
      if (stat) truncateSync(path, before.length);
      else unlinkSync(path);
    }
    throw error;
  }
}

// Both Git status and staging may run external filters. Disable each effective
// driver when inspecting checkouts and previewing commits.
export function previewFilters(root: string) {
  const cached = preview?.get(root);
  if (cached) return cached;
  const overrides = filterOverrides(root);
  preview?.set(root, overrides);
  return overrides;
}

function filterOverrides(root: string) {
  const keys = runGit(
    root,
    [
      "config",
      "--null",
      "--name-only",
      "--get-regexp",
      "^filter\\..*\\.(clean|smudge|process|required)$",
    ],
    true,
  );
  const drivers = new Set(
    keys
      .split("\0")
      .filter(Boolean)
      .map((key) => key.slice(7, key.lastIndexOf("."))),
  );
  const args = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
  for (const name of drivers) {
    if (name.includes("=") || name.includes("\ufffd"))
      throw new Error("Cannot safely disable a Git filter for this preview.");
    for (const setting of ["clean=", "process=", "smudge=", "required=false"])
      args.push("-c", `filter.${name}.${setting}`);
  }
  return { args, drivers };
}
