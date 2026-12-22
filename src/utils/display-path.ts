import { homedir } from "node:os";
import { sep } from "node:path";

export function displayPath(path: string) {
  const home = homedir();
  return path === home || path.startsWith(home + sep) ? "~" + path.slice(home.length) : path;
}
