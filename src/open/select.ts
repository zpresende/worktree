import { Cancelled, Declined } from "../prompts/navigation";
import { branches } from "../add/branches";
import { prUrl, remoteRepo, resolveReview } from "../add/review";
import { type Values, UsageError } from "../new/naming";
import { interactive, visible } from "../new/output";
import { choose } from "../prompts/new";
import { branchMatcher } from "../prompts/targets";
import { registrations, type Tree } from "../remove/inspect";
import type { Repository } from "../utils/git";
import { check, type Target } from "./checkout";
import { activity, identity } from "./history";
import { pick } from "./picker";

export type Selection = {
  main?: boolean;
  multiple?: boolean;
  pr?: string;
  dryRun?: boolean;
  printPath?: boolean;
};
type Navigation = { previous?: string };
type Creation = { target: string; remote?: string };

async function offer(
  repo: Repository,
  input: string,
  pr?: string,
  matches?: (branch?: string) => boolean,
): Promise<Creation | undefined> {
  const { refs, remotes } = branches(repo);
  let request: Creation;
  if (pr) {
    const url = prUrl(input);
    const previous = resolveReview(repo.main, pr, url?.url).review;
    const sources = remotes
      .map((remote) => ({ remote, repo: remoteRepo(repo.main, remote) }))
      .filter(
        (s) =>
          s.repo &&
          (!url || url.repo === s.repo) &&
          (!previous ||
            (previous.remote === s.remote && previous.url === "https://" + s.repo + "/pull/" + pr)),
      );
    if (!sources.length) throw new Error("No matching GitHub remote for this repository.");
    const remote =
      sources.length === 1
        ? sources[0]!.remote
        : await choose(
            "Which remote hosts this pull request?",
            sources.map((s) => s.remote),
          );
    const base = sources.find((s) => s.remote === remote)!.repo!;
    request = { target: "https://" + base + "/pull/" + pr, remote };
    console.log("◇  No local review exists for PR #" + pr + ".\n│  Repository  " + base);
  } else {
    const candidates = [...refs.values()].filter(
      (b) =>
        matches?.(b.name) &&
        (!b.remote || (!input.startsWith("refs/heads/") && !refs.has("refs/heads/" + b.name))),
    );
    if (!candidates.length) return;
    const target =
      candidates.length === 1
        ? candidates[0]!.ref
        : await choose(
            "Which branch would you like to check out?",
            candidates.map((b) => b.ref),
          );
    const branch = refs.get(target)!;
    request = { target, remote: branch.remote };
    console.log(
      "◇  No worktree exists for " +
        visible(input) +
        ".\n│  Branch  " +
        branch.name +
        "\n│  Source  " +
        (branch.remote ?? "Local"),
    );
  }
  const question = pr
    ? "Would you like to create a review worktree?"
    : "Would you like to create a worktree for this branch?";
  if ((await choose(question, ["Create and open", "Cancel"])) === "Cancel") throw new Declined();
  return request;
}

function previous(repo: Repository, trees: Tree[], navigation?: Navigation) {
  const entries = navigation
    ? navigation.previous
      ? [{ id: navigation.previous }]
      : []
    : activity(repo);
  if (!entries.length) return;
  const ids = new Map<string, Tree>();
  for (const tree of trees) {
    if (!navigation && tree.path === repo.root) continue;
    try {
      ids.set(identity(tree.path), tree);
    } catch {
      /* Missing or inaccessible. */
    }
  }
  for (const entry of entries) {
    const tree = ids.get(entry.id);
    if (tree)
      try {
        return check(repo, tree);
      } catch {
        /* Skip invalid registrations. */
      }
  }
}

export async function select(
  repo: Repository,
  values: Pick<Values, "ticketPrefix" | "noTicketLabel">,
  args: string[],
  opts: Selection,
  navigation?: Navigation,
): Promise<{ targets: Target[]; skipped: number; create?: Creation }> {
  const ask = interactive && !opts.printPath;
  const preview = !!opts.dryRun;
  const trees = registrations(repo.root);
  const picker = (multiple = false, initial?: Target[]) =>
    pick(repo, trees, multiple, preview, initial, !!navigation);
  const inputs = opts.main ? ["--main"] : opts.pr ? ["PR #" + opts.pr] : args;
  if (!inputs.length) {
    if (!ask) throw new UsageError("Supply an explicit target outside an interactive terminal.");
    return { targets: await picker(!!opts.multiple), skipped: 0 };
  }
  const selected = new Map<string, Target>();
  const problems: string[] = [];
  async function resolve(input: string): Promise<Target | Creation> {
    const url = prUrl(input);
    const number = opts.pr ?? url?.number;
    let choices: Tree[];
    let matches: Awaited<ReturnType<typeof branchMatcher>>;
    if (input === "-") {
      const last = previous(repo, trees, navigation);
      if (last) return last;
      const message = !navigation
        ? "No previous worktree found for this project."
        : navigation.previous
          ? "The previous worktree is no longer available."
          : "No previous worktree in this terminal session.";
      if (!ask) throw new Error(message);
      console.warn(message);
      if (
        (await choose("Would you like to select a worktree?", ["Select a worktree", "Cancel"])) ===
        "Cancel"
      )
        throw new Declined();
      return (await picker())[0]!;
    }
    if (opts.main || input === ".")
      choices = trees.filter((t) => t.path === (opts.main ? repo.main : repo.root));
    else if (number) {
      const { branch } = resolveReview(repo.main, number, url?.url);
      choices = trees.filter((t) => t.branch === branch);
    } else {
      matches = await branchMatcher(input, values, !ask, !navigation);
      if (!matches) return (await picker())[0]!;
      choices = trees.filter((t) => matches?.(t.branch));
    }
    if (choices.length === 0) {
      const error = number
        ? "No matching local review for PR #" +
          number +
          ". Check the repository and use worktree add to create a review."
        : "No matching worktree for " +
          visible(input) +
          ". Check remote branches with worktree add or create a branch with worktree new.";
      if (navigation) throw new Error(error + " Run worktree cd to browse.");
      if (!ask || preview || inputs.length !== 1 || opts.main || input === ".")
        throw new Error(error);
      const create = await offer(repo, input, number, matches);
      if (create) return create;
      console.warn(error);
      if (
        (await choose("How would you like to continue?", ["Select another worktree", "Cancel"])) ===
        "Cancel"
      )
        throw new Declined();
      return (await picker())[0]!;
    }
    let target: Target;
    if (choices.length > 1) {
      if (!ask)
        throw new Error(
          "Multiple worktrees match. Specify a full ref:\n" +
            choices.map((t) => "refs/heads/" + t.branch).join("\n"),
        );
      console.log("◇  " + choices.length + " worktrees match " + visible(input));
      target = (await pick(repo, choices, false, preview, [], !!navigation))[0]!;
    } else target = check(repo, choices[0]!);
    if (number && (target.review?.number !== number || (url && url.url !== target.review.url)))
      throw new Error("The checkout does not match this PR review. Inspect local Git settings.");
    return target;
  }
  for (const input of inputs) {
    try {
      const result = await resolve(input);
      if ("target" in result) return { targets: [], skipped: 0, create: result };
      selected.set(result.id, result);
    } catch (error) {
      if (
        error instanceof UsageError ||
        error instanceof Cancelled ||
        inputs.length === 1 ||
        error instanceof Declined
      )
        throw error;
      problems.push(visible(input) + " · " + (error as Error).message);
    }
  }
  const targets = [...selected.values()];
  if (problems.length) {
    if (!ask || !targets.length || preview) throw new Error(problems.join("\n"));
    console.log(
      "◇  Ready to open\n" +
        targets.map((t) => "│  ✓ " + t.name).join("\n") +
        "\n▲  Unavailable\n" +
        problems.join("\n"),
    );
    const action = await choose("How would you like to continue?", [
      "Open " + targets.length + " available worktree" + (targets.length === 1 ? "" : "s"),
      "Edit selection",
      "Cancel",
    ]);
    if (action === "Cancel") throw new Declined();
    if (action === "Edit selection") return { targets: await picker(true, targets), skipped: 0 };
  }
  return { targets, skipped: problems.length };
}
