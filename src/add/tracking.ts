import { git } from "../utils/git";
import type { Branch } from "./branches";

// Git refspecs allow one wildcard, including in the middle of a component.
// Return its capture so both sides of the mapping must describe the same branch.
function capture(pattern: string, value: string) {
  const star = pattern.indexOf("*");
  if (star < 0) return pattern === value ? "" : undefined;
  const suffix = pattern.slice(star + 1);
  if (
    value.length >= star + suffix.length &&
    value.startsWith(pattern.slice(0, star)) &&
    value.endsWith(suffix)
  )
    return value.slice(star, value.length - suffix.length);
}

// A one-off fetch can populate refs/remotes even when Git cannot use the
// resulting ref as an upstream. Check both directions before creating anything.
export function checkTracking(main: string, source: Branch) {
  const rules = git(main, ["config", "--null", "--get-regexp", "^remote\\..*\\.fetch$"], true);
  const head = "refs/heads/" + source.name;
  let mapped = false;
  for (const entry of rules.split("\0")) {
    if (!entry) continue;
    const split = entry.indexOf("\n");
    const remote = entry.slice("remote.".length, split - ".fetch".length);
    const spec = entry.slice(split + 1).replace(/^\+/, "");
    if (spec.startsWith("^")) {
      if (remote === source.remote && capture(spec.slice(1), head) !== undefined)
        throw new Error(
          `The fetch rules for ${remote} exclude ${source.name}. Review remote.${remote}.fetch.`,
        );
      continue;
    }
    const [from, to] = spec.split(":");
    if (!from || !to) continue;
    const target = capture(to, source.ref);
    const origin = capture(from, head);
    if (target === undefined && (remote !== source.remote || origin === undefined)) continue;
    if (remote !== source.remote || target !== origin)
      throw new Error(
        "Conflicting fetch rules for " + source.ref + ". Review remote." + remote + ".fetch.",
      );
    mapped = true;
  }
  if (!mapped)
    throw new Error(
      `Cannot track ${source.remote}/${source.name}. The remote's fetch rules do not cover this branch. Include it in remote.${source.remote}.fetch and retry.`,
    );
}
