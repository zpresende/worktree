import { Declined } from "../prompts/navigation";
import { git } from "../utils/git";
import { choose } from "../prompts/new";
import type { Output } from "../new/output";
import { clean, type guard } from "./checkout";

export async function version(
  main: string,
  plan: ReturnType<typeof guard>,
  next: string | undefined,
  update: boolean | undefined,
  ask: boolean,
  preview: boolean,
  out: Output,
  open?: string,
) {
  const { local, review, tree } = plan;
  if (!local) return { commit: next };
  const head = local.head;
  if (!review && tree) return { commit: head };
  if (!next) {
    if (local.upstream && !review) {
      out.warn("The upstream is unavailable.");
      if (
        !preview &&
        update !== false &&
        (update ||
          !ask ||
          (await choose("Use the local version?", ["Cancel", "Keep local version"])) === "Cancel")
      ) {
        if (ask && !update) throw new Declined();
        throw new Error("Use --no-update to keep the local version.");
      }
    }
    return { commit: head };
  }
  if (head === next || update === false) return { commit: head };
  const base = git(main, ["merge-base", head, next], true);
  if ((review && review.head !== head) || base !== head) {
    const ahead = base === next;
    const reason = review
      ? "Local commits or rewritten PR history."
      : ahead
        ? "Local branch has unpublished commits."
        : "Local branch and upstream have diverged.";
    out.warn(reason + " Preserving local history.");
    if (!ahead || review) {
      if (
        update ||
        (!preview &&
          (!ask ||
            (await choose("Use the local version?", ["Cancel", "Keep local version"])) ===
              "Cancel"))
      ) {
        if (ask && !update) throw new Declined();
        throw new Error("Cannot fast-forward. Use --no-update to keep the local version.");
      }
    }
    return { commit: head };
  }
  if (tree) clean(tree, main, next);
  out.line("│  Fast-forward  " + head.slice(0, 8) + " → " + next.slice(0, 8));
  if (update) return { commit: next };
  if (preview) return { commit: next, pending: true };
  if (!ask)
    throw new Error("Choose --update to fast-forward or --no-update to keep the local version.");
  const options = tree
    ? open
      ? ["Update and open in " + open, "Open without updating", "Exit"]
      : ["Update", "Keep local version", "Exit"]
    : ["Update to the latest remote commit", "Keep the local version", "Cancel"];
  const choice = await choose("Which version would you like to check out?", options);
  if (choice === "Cancel") throw new Declined();
  return {
    commit: choice === options[0] ? next : head,
    exit: choice === "Exit",
    open: !!tree && !!open,
  };
}
