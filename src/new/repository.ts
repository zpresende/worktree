import { checkDirectory, worktreeRoot } from "../config/directory";
import { leadingTicket } from "../config/tickets";
import { statSync, lstatSync, realpathSync, mkdirSync, rmdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { baseBranches, git, type Repository } from "../utils/git";
import { UsageError } from "./naming";

export class BranchExists extends Error {}

export class DirectoryError extends Error {
  constructor(
    message: string,
    readonly directory: string,
    readonly advice: string,
  ) {
    super(message);
  }
}

export function destination(repo: Repository, directory: string, branch: string) {
  const parent = worktreeRoot(repo.main, directory);
  const path = join(parent, branch);
  if (/\p{Cc}/u.test(path))
    throw new UsageError(
      "The destination contains control characters. Choose another worktreeDirectory.",
    );
  checkDirectory(dirname(path));
  return path;
}

export function inspect(repo: Repository) {
  const { detected, remoteBase, branches } = baseBranches(repo.main);
  const remotes = git(repo.main, ["remote"])
    .split("\n")
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const remoteOf = (name: string) => remotes.find((r) => name.startsWith(r + "/"));
  return { detected, remoteBase, branches, remotes, remoteOf };
}
type Snapshot = ReturnType<typeof inspect>;

export function startingPoint(
  repo: Repository,
  state: Snapshot,
  requested: string | undefined,
  fetch: boolean,
  policy: "checkout" | "origin" = "checkout",
) {
  const name = requested ?? state.detected;
  const autoRemote = !requested && state.remotes.includes("origin") ? "origin" : undefined;
  if (!requested && policy === "origin" && !state.remoteBase)
    return {
      name: "origin/HEAD",
      ref: undefined,
      cwd: repo.main,
      remote: autoRemote,
      fetch: fetch && !!autoRemote,
    };
  if (name === "HEAD")
    return {
      name,
      ref: "HEAD",
      cwd: requested ? repo.root : repo.main,
      remote: autoRemote,
      fetch: fetch && !!autoRemote,
    };
  // Match exact names, including disambiguated short names emitted by Git.
  const matches = [...state.branches].filter(
    ([ref, short]) =>
      ref === name || short === name || ref.replace(/^refs\/(heads|remotes)\//, "") === name,
  );
  if (matches.length > 1)
    throw new Error(
      `Ambiguous base branch "${name}". Use --base with a full ref.${matches.map(([ref]) => " " + ref).join("")}`,
    );
  const ref = matches[0]?.[0];
  const remote =
    autoRemote ??
    (ref?.startsWith("refs/heads/")
      ? undefined
      : state.remoteOf((ref ?? name).replace(/^refs\/remotes\//, "")));
  return { name, ref, cwd: repo.main, remote, fetch: fetch && !!remote };
}

export function baseCommit(base: ReturnType<typeof startingPoint>, state: Snapshot) {
  if (!base.ref) {
    if (!state.branches.size)
      throw new Error(
        "No starting commit was found. Make an initial commit or fetch a base branch.",
      );
    const choices = [...state.branches.values()].slice(0, 8).join(", ");
    throw new Error(
      `Base branch "${base.name}" was not found.${choices ? " Available branches: " + choices + "." : ""} Use --base or update .worktree.json.`,
    );
  }
  try {
    return git(base.cwd, ["rev-parse", "--verify", "--end-of-options", base.ref + "^{commit}"]);
  } catch {
    throw new Error(
      `No starting commit for ${base.name}. Make an initial commit or select another base with --base.`,
    );
  }
}

export function registered(repo: Repository, branch: string, path: string) {
  const records = git(repo.main, ["worktree", "list", "--porcelain", "-z"]).split("\0\0");
  return records.some((record) => {
    const fields = record.split("\0");
    return (
      fields[0] === "worktree " + realpathSync(path) &&
      fields.includes("branch refs/heads/" + branch)
    );
  });
}

// Check the filesystem holding the refs, which can differ from the checkout.
// Comparing existing paths avoids writing a probe during previews.
export function checkBranchCase(main: string, refs: Iterable<string>, branch: string) {
  const wanted = "refs/heads/" + branch;
  const fold = (name: string) => name.normalize("NFC").toLowerCase();
  const key = fold(wanted);
  for (const ref of refs) {
    if (ref === wanted || !ref.startsWith("refs/heads/") || fold(ref) !== key) continue;
    const common = git(main, ["rev-parse", "--path-format=absolute", "--git-common-dir"]);
    const head = statSync(join(common, "HEAD"));
    const alias = statSync(join(common, "head"), { throwIfNoEntry: false });
    if (alias && alias.dev === head.dev && alias.ino === head.ino)
      throw new BranchExists(
        `Local branch already exists: ${ref.slice("refs/heads/".length)}. Choose a different name on this case-insensitive filesystem.`,
      );
  }
}

// rev-parse can resolve a differently cased loose ref on macOS.
export function exactBranchTip(main: string, branch: string) {
  const wanted = "refs/heads/" + branch;
  const lines = git(main, ["for-each-ref", "--format=%(refname)%09%(objectname)", wanted]);
  return lines
    .split("\n")
    .find((line) => line.startsWith(wanted + "\t"))
    ?.split("\t")[1];
}

export function conflicts(
  repo: Repository,
  state: Snapshot,
  branch: string,
  path: string,
  ticket: string,
  label?: string | null,
) {
  git(repo.main, ["check-ref-format", "--branch", branch]);
  const registrations = git(repo.main, ["worktree", "list", "--porcelain", "-z"]).split("\0\0");
  for (const record of registrations) {
    const fields = record.split("\0");
    const dir = fields[0]?.slice("worktree ".length);
    if (!dir || (dir !== path && !fields.includes("branch refs/heads/" + branch))) continue;
    if (!lstatSync(dir, { throwIfNoEntry: false }))
      throw new DirectoryError(
        "Registered worktree is missing at",
        dir,
        "Inspect git worktree list and git worktree prune --dry-run before proceeding.",
      );
    throw new DirectoryError(
      "Worktree already exists at",
      dir,
      "Open it there or choose another branch.",
    );
  }
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw new DirectoryError("Destination already exists at", path, "Choose a different path.");
  if (state.branches.has("refs/heads/" + branch))
    throw new BranchExists(`Local branch already exists: ${branch}. Choose a different name.`);
  checkBranchCase(repo.main, state.branches.keys(), branch);
  const duplicate = new Set<string>();
  const exact: string[] = [];
  const ticketPattern = ticket
    ? new RegExp("(^|[^a-z0-9])" + ticket + "([^a-z0-9]|$)", "i")
    : undefined;
  for (const ref of state.branches.keys()) {
    const remote = ref.startsWith("refs/remotes/");
    const short = ref.replace(/^refs\/(heads|remotes)\//, "");
    const prefix = remote ? (state.remoteOf(short) ?? short.split("/")[0]) : undefined;
    const local = prefix ? short.slice(prefix.length + 1) : short;
    if (remote && local === branch) exact.push(short);
    const segment = local.split("/")[1];
    const ticketless =
      label &&
      segment &&
      !leadingTicket(segment) &&
      segment.toUpperCase().startsWith(label.toUpperCase() + "-");
    if (!ticketless && ticketPattern?.test(local)) duplicate.add(local);
  }
  if (exact.length)
    throw new BranchExists(
      `Remote branch already exists: ${exact.join(", ")}. Choose a different name.`,
    );
  return [...duplicate].sort();
}

// Reserve the leaf exclusively. Git otherwise accepts an existing empty directory.
export function reserve(path: string) {
  checkDirectory(dirname(path));
  mkdirSync(dirname(path), { recursive: true });
  checkDirectory(dirname(path));
  mkdirSync(path);
  const created = lstatSync(path);
  return () => {
    try {
      const current = lstatSync(path);
      if (created.dev === current.dev && created.ino === current.ino) rmdirSync(path);
    } catch {
      /* Leave any nonempty or replaced directory intact. */
    }
  };
}
