import { lstatSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, parse, resolve, sep } from "node:path";

// Walk from the filesystem root so a symlink is rejected before following it,
// including when some of the destination directories do not exist yet.
export function checkDirectory(path: string) {
  if (/\p{Cc}/u.test(path)) throw new Error("Directory paths cannot contain control characters.");
  let parent = parse(path).root;
  const parts = path.slice(parent.length).split(sep);
  if (parts.some((part) => part.toLowerCase() === ".git"))
    throw new Error("Choose a directory outside Git's metadata.");
  for (const part of parts) {
    parent = join(parent, part);
    const stat = lstatSync(parent, { throwIfNoEntry: false });
    if (!stat) break;
    if (stat.isSymbolicLink()) throw new Error("Refusing symlink in worktree directory: " + parent);
    if (!stat.isDirectory()) throw new Error("Expected a directory at " + parent + ".");
  }
}

export function worktreeRoot(main: string, template: string) {
  const path = template.replaceAll("{repo}", () => basename(main));
  const root =
    path === "~" || path.startsWith("~/")
      ? resolve(homedir(), "." + path.slice(1))
      : resolve(main, path);
  checkDirectory(root);
  return root;
}
