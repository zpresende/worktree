import { createHash } from "node:crypto";
import { accessSync, constants, lstatSync, realpathSync, writeSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { z } from "zod";
import { check, type Target } from "../open/checkout";
import { identity, record } from "../open/history";
import { registrations } from "../remove/inspect";
import { git, type Repository } from "../utils/git";

const id = z.string().regex(/^[a-f0-9]{64}$/);
const history = z.record(id, z.object({ id, directory: z.string() }));
type Visit = z.infer<typeof history>[string];
const invalid = "Could not verify the previous directory. Run worktree cd to select a worktree.";

// Keep paths from other repositories out of subprocess environments.
const rawHistory = process.env.WORKTREE_CD_HISTORY;
delete process.env.WORKTREE_CD_HISTORY;

export function visits() {
  if (!rawHistory) return {};
  try {
    return history.parse(JSON.parse(rawHistory));
  } catch {
    throw new Error("Invalid shell history. Start a new terminal session.");
  }
}

export function destination(target: Target, visit?: Visit) {
  const root = target.tree.path;
  if (!visit || target.id !== visit.id || visit.directory === root) return root;
  const dir = visit.directory;
  if (/\p{Cc}/u.test(dir) || !dir.startsWith(root + "/") || resolve(dir) !== dir)
    throw new Error(invalid);
  // Walk each component so even a dangling symlink cannot look like a deleted folder.
  let current = root;
  for (const component of relative(root, dir).split("/")) {
    current = join(current, component);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat) return root;
    if (!stat.isDirectory() || lstatSync(join(current, ".git"), { throwIfNoEntry: false }))
      throw new Error(invalid);
  }
  accessSync(dir, constants.X_OK);
  if (realpathSync(dir) !== dir || git(dir, ["rev-parse", "--show-toplevel"]) !== root)
    throw new Error(invalid);
  return dir;
}

// Bind the shell's move to the exact approved checkout, directory and origin.
// Only the confirmation process, running inside the destination, records the visit.
function token(
  repo: Repository,
  target: Target,
  directory: string,
  origin: Visit,
  verbose: boolean,
) {
  const stat = lstatSync(directory, { bigint: true });
  if (!stat.isDirectory() || realpathSync(directory) !== directory)
    throw new Error("Destination changed. Run worktree cd again.");
  const digest = createHash("sha256")
    .update(
      JSON.stringify([
        identity(repo.main),
        target.stamp,
        target.tree.locked,
        directory,
        String(stat.dev),
        String(stat.ino),
        origin,
        verbose,
      ]),
    )
    .digest("hex");
  return origin.id + digest + (verbose ? "1" : "0");
}

export function sendMove(repo: Repository, target: Target, dir: string, verbose: boolean) {
  const origin = { id: identity(repo.root), directory: process.cwd() };
  if (/\p{Cc}/u.test(origin.directory))
    throw new Error("The current directory contains control characters.");
  writeSync(3, token(repo, target, dir, origin, verbose) + ":" + dir + ":end");
}

export function confirmMove(repo: Repository, expected: string) {
  const origin = { id: expected.slice(0, 64), directory: process.env.WORKTREE_CD_ORIGIN ?? "" };
  const verbose = expected.endsWith("1");
  const tree = registrations(repo.root).find((t) => t.path === repo.root);
  if (!tree) throw new Error("The destination is no longer registered.");
  const target = check(repo, tree);
  if (token(repo, target, process.cwd(), origin, verbose) !== expected)
    throw new Error("The destination changed during navigation.");
  const session = visits();
  if (target.id !== origin.id) {
    session[identity(repo.main)] = origin;
    record(repo, repo.root);
  }
  if (verbose) console.error("Directory changed.");
  process.stdout.write(JSON.stringify(session));
}
