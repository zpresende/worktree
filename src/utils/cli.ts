import { InvalidArgumentError, Option } from "commander";
import { styleText } from "node:util";
import { InvalidConfig } from "../config/files";
import { UsageError } from "../new/naming";
import { visible, type Output } from "../new/output";
import { DirectoryError } from "../new/repository";
import { Cancelled, Declined } from "../prompts/navigation";

export function prOption(description: string) {
  return new Option("-p, --pr <number>", description).argParser((value, previous) => {
    if (previous !== undefined) throw new InvalidArgumentError("Specify --pr only once.");
    return value;
  });
}

export function usageHint(command: string) {
  return "Run " + (command === "worktree" ? command : "worktree " + command) + " --help for usage.";
}

export function diagnostic(message: string) {
  return styleText("red", "✗") + "  " + message;
}

const interruptions: Record<string, string> = {
  new: "Worktree creation",
  add: "Checkout",
  open: "Opening worktrees",
  cd: "Navigation",
  remove: "Removal",
  sync: "Sync",
  commit: "Commit",
  setup: "Setup",
};

export function reportFailure(
  command: string,
  error: unknown,
  options: {
    out?: Output;
    partial?: boolean;
    recovery?: string;
  } = {},
) {
  const interrupted = error instanceof Cancelled;
  const invalid = error instanceof UsageError || error instanceof InvalidConfig;
  let message = error instanceof Error ? error.message : String(error);
  if (interrupted) message = (interruptions[command] ?? "Operation") + " interrupted.";
  if (error instanceof DirectoryError) {
    const path = options.out?.directory(error.directory) ?? error.directory;
    message += " " + visible(path) + ". " + error.advice;
  }
  console.error(interrupted || error instanceof Declined ? "└  " + message : diagnostic(message));
  if (options.recovery) console.error(options.recovery);
  if (invalid && !options.partial) console.error(usageHint(command));
  process.exitCode = interrupted ? 130 : options.partial ? 3 : invalid ? 2 : 1;
}
