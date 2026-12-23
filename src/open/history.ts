import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import type { Repository } from "../utils/git";

// A branch or path can be reused. Include the identity of Git's checkout marker.
export function identity(path: string) {
  const stat = statSync(join(path, ".git"), { bigint: true });
  return createHash("sha256")
    .update([path, stat.dev, stat.ino, stat.birthtimeNs].join("\0"))
    .digest("hex");
}

const entries = z.array(z.object({ id: z.string(), time: z.number().nonnegative() }));
type History = z.infer<typeof entries>;
const directory = join(homedir(), ".local", "state", "worktree");
const fileFor = (repo: Repository) => join(directory, identity(repo.main) + ".json");

function read(file: string): History {
  try {
    return entries.parse(JSON.parse(readFileSync(file, "utf8")));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}
function warn(error: unknown) {
  const code = (error as NodeJS.ErrnoException).code;
  const reason =
    code === "EEXIST"
      ? "History is busy. Wait for other worktree commands to finish before retrying."
      : error instanceof SyntaxError || error instanceof z.ZodError
        ? "The history file is invalid. Check the JSON in ~/.local/state/worktree/."
        : "Check access to ~/.local/state/worktree/" + (code ? " (" + code + ")" : "") + ".";
  console.warn("▲  Could not access local worktree history. " + reason);
}
export function activity(repo: Repository) {
  try {
    return read(fileFor(repo));
  } catch (error) {
    warn(error);
    return [];
  }
}

// Read under the lock so concurrent invocations retain each other's events.
// Array order breaks timestamp ties and makes a previous visit independent of Git dates.
function update(repo: Repository, id: string, remove: boolean) {
  const file = fileFor(repo);
  if (remove && !statSync(file, { throwIfNoEntry: false })) return;
  try {
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  } catch (error) {
    // Another first visit may have created the directory concurrently.
    if ((error as NodeJS.ErrnoException).code !== "EEXIST" || !statSync(directory).isDirectory())
      throw error;
  }
  const lock = file + ".lock";
  // A busy writer must be able to finish, but a stale lock must never block
  // editor launches indefinitely. Never remove another process's lock.
  const deadline = performance.now() + 2000;
  for (;;) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || performance.now() >= deadline)
        throw error;
      Bun.sleepSync(20);
    }
  }
  const temp = join(directory, randomUUID());
  try {
    const current = read(file).filter((entry) => entry.id !== id);
    if (!remove) current.unshift({ id, time: Date.now() });
    writeFileSync(temp, JSON.stringify(current), { mode: 0o600, flag: "wx" });
    renameSync(temp, file);
  } finally {
    rmdirSync(lock);
    if (statSync(temp, { throwIfNoEntry: false })) unlinkSync(temp);
  }
}

export function record(repo: Repository, path: string) {
  try {
    update(repo, identity(path), false);
  } catch (error) {
    warn(error);
  }
}

export function forgetAfterRemoval(repo: Repository, path: string) {
  try {
    const id = identity(path);
    return () => {
      try {
        update(repo, id, true);
      } catch (error) {
        warn(error);
      }
    };
  } catch (error) {
    warn(error);
    return () => {};
  }
}
