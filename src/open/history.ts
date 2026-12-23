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
function warn() {
  console.warn("Could not access local worktree history. Check ~/.local/state/worktree/.");
}
export function activity(repo: Repository) {
  try {
    return read(fileFor(repo));
  } catch {
    warn();
    return [];
  }
}

// Read under the lock so concurrent invocations retain each other's events.
// Array order breaks timestamp ties and makes a previous visit independent of Git dates.
function update(repo: Repository, id: string, remove: boolean) {
  const file = fileFor(repo);
  if (remove && !statSync(file, { throwIfNoEntry: false })) return;
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const lock = file + ".lock";
  for (let attempt = 0; ; attempt++) {
    try {
      mkdirSync(lock, { mode: 0o700 });
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST" || attempt >= 50) throw error;
      Bun.sleepSync(10);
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
  } catch {
    warn();
  }
}

export function forgetAfterRemoval(repo: Repository, path: string) {
  try {
    const id = identity(path);
    return () => {
      try {
        update(repo, id, true);
      } catch {
        warn();
      }
    };
  } catch {
    warn();
    return () => {};
  }
}
