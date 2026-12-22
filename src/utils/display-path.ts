import { homedir } from "node:os";
import { relative, sep } from "node:path";

export function displayPath(path: string) {
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? "~" + path.slice(home.length) : path;
}

export function displayDirectory(path: string) {
  const local = relative(process.cwd(), path);
  if (!local) return ".";
  // Keep siblings readable without making users count multiple parent traversals.
  const twoParents = ".." + sep + "..";
  if (local === twoParents || local.startsWith(twoParents + sep)) return displayPath(path);
  if (local === ".." || local.startsWith(".." + sep)) return local;
  return "." + sep + local;
}
