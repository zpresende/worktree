import { writeSync } from "node:fs";
import { basename } from "node:path";
import type { Command } from "commander";
import { prNumber, prUrl } from "../add/review";
import { confirmMove, destination, sendMove, visits } from "../cd/session";
import { InvalidConfig } from "../config/files";
import { loadConfiguration } from "../config/resolve";
import { UsageError } from "../new/naming";
import { interactive, quote, visible } from "../new/output";
import { changes, recheck, state, type Target } from "../open/checkout";
import { identity } from "../open/history";
import { select, type Selection } from "../open/select";
import { Declined } from "../prompts/navigation";
import { choose } from "../prompts/new";
import { prOption } from "../utils/cli";
import { displayPath } from "../utils/display-path";
import { findRepository, type Repository } from "../utils/git";
import { instructions } from "./shell-init";

type Options = Omit<Selection, "multiple"> & { verbose?: boolean };

function stay() {
  if (process.env.WORKTREE_CD_PLAN === "1") writeSync(3, "stay");
}

export function registerCd(program: Command) {
  program
    .command("cd")
    .description("Change the current terminal's directory to a worktree")
    .argument("[target]", "Branch, ticket, PR URL, . or -")
    .optionsGroup("Target options:")
    .option("--main", "Navigate to the main checkout")
    .addOption(prOption("Navigate to a local pull request review"))
    .optionsGroup("Output options:")
    .option("-n, --dry-run", "Preview the destination without navigating")
    .option("-v, --verbose", "Show navigation details and absolute paths")
    .option("--print-path", "Print only the absolute destination path")
    .addHelpText(
      "after",
      "\nExamples:\n  worktree cd\n  worktree cd feature/ACME-123-add-search\n  worktree cd 123\n  worktree cd --main\n  worktree cd .\n  worktree cd -\n  worktree cd --pr 456\n\nShell integration:\n  Run worktree shell-init for installation instructions.",
    )
    .on("--help", stay)
    .action((input, opts) =>
      process.env.WORKTREE_CD_CONFIRM
        ? confirmNavigation(process.env.WORKTREE_CD_CONFIRM)
        : navigate(input, opts),
    );
}

function settings(repo: Repository, input?: string) {
  try {
    return { noTicketLabel: null, ...loadConfiguration(repo, true).settings };
  } catch (error) {
    if (!(error instanceof InvalidConfig)) throw error;
    if (input && /^(?:\d+|no-ticket|no-jira)$/i.test(input))
      throw new UsageError(
        visible(error.message) + " Supply an exact branch or full ref such as refs/heads/main.",
      );
    console.warn("▲  " + visible(error.message) + " Ticket shortcuts are unavailable.");
    return { noTicketLabel: null };
  }
}

function missingIntegration(path?: string): never {
  throw new Error(
    "Shell integration is required to change directories.\n\n" +
      instructions() +
      (path ? "\n\nTo navigate there now, run\n\n   cd -- " + quote(path) : ""),
  );
}

function approval(target: Target) {
  if (target.source === "fork") return target.name + " comes from an external repository.";
  if (target.source === "unknown")
    return "The source of " + target.name + " cannot be verified locally.";
}

async function approve(target: Target) {
  const reason = approval(target);
  if (!reason) return;
  console.error(
    "▲  " + reason + "\n   Your shell may run commands automatically when entering this directory.",
  );
  if (!interactive) throw new Error("Confirmation required. Run worktree cd interactively.");
  if (
    (await choose("Navigate to " + target.name + "?", ["Cancel", "Navigate to worktree"])) ===
    "Cancel"
  )
    throw new Declined();
}

async function details(repo: Repository, target: Target, dir: string, opts: Options) {
  const badges = [...state(repo, target), await changes(target)].filter(Boolean);
  const lines = [
    "Branch      " + (target.tree.branch ?? target.name),
    ...(opts.verbose
      ? ["Origin      " + visible(process.cwd()), "Revision    " + target.tree.head]
      : []),
    "Directory   " + (opts.verbose ? dir : displayPath(dir)),
    "Status      " + (badges.join(" · ") || "Clean"),
  ];
  if (target.review) {
    const source = target.source ?? "unknown";
    lines.push(
      "Review      #" + target.review.number,
      "Source      " + source[0]!.toUpperCase() + source.slice(1),
      "Approval    " + (approval(target) ? "Required" : "Not required"),
    );
  }
  if (opts.dryRun && !opts.printPath)
    console.log(
      "┌  Change directory · " +
        visible(basename(repo.main)) +
        "\n◇  Dry run · No changes will be made\n\n" +
        lines.join("\n"),
    );
  else console.error(lines.join("\n"));
}

async function navigate(input: string | undefined, opts: Options) {
  const count = [opts.main, opts.pr !== undefined, input !== undefined].filter(Boolean).length;
  if (count > 1) throw new UsageError("Choose only one of --main, --pr or a positional target.");
  if (!count && (opts.printPath || !interactive))
    throw new UsageError("Supply one explicit target for --print-path or noninteractive use.");
  if (opts.pr !== undefined) prNumber(opts.pr);
  if (input !== undefined) {
    if (!input.trim()) throw new UsageError("Supply a nonempty target.");
    prUrl(input);
  }
  let repo: Repository | undefined;
  try {
    repo = findRepository();
  } catch (error) {
    if (!/must be run in a work tree|non-bare main checkout/.test((error as Error).message))
      throw error;
  }
  if (!repo) throw new Error("Run worktree cd inside a Git checkout.");
  const integrated = process.env.WORKTREE_CD_PLAN === "1";
  if (input === "-" && !integrated) missingIntegration();
  const visit = input === "-" ? visits()[identity(repo.main)] : undefined;
  const { targets } = await select(repo, settings(repo, input), input ? [input] : [], opts, {
    previous: visit?.id,
  });
  const target = targets[0]!;
  const dir = destination(target, visit);
  const moving = dir !== process.cwd();
  if (opts.verbose || (opts.dryRun && !opts.printPath)) await details(repo, target, dir, opts);
  if ((moving || !integrated) && !opts.dryRun && !opts.printPath) await approve(target);
  recheck(repo, target, "Run worktree cd again.");
  if (dir !== destination(target, visit))
    throw new Error("The destination changed. Run worktree cd again.");
  if (opts.printPath) console.log(dir);
  if (opts.dryRun || opts.printPath) return stay();
  if (!integrated) missingIntegration(dir);
  if (!moving) return stay();
  sendMove(repo, target, dir, !!opts.verbose);
}

function confirmNavigation(expected: string) {
  const repo = findRepository();
  if (!repo) throw new Error("The destination is no longer a Git checkout.");
  confirmMove(repo, expected);
}
