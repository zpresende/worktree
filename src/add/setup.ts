import { git, type Repository } from "../utils/git";
import { projectAtRevision } from "../config/resolve";
import { commandTrust } from "../config/trust";
import { type Output } from "../new/output";
import { type Values } from "../new/naming";
import { steps } from "../sync/commands";
import type { Tree } from "../remove/inspect";
import { approve, commandList, selectCommands } from "../prompts/new";

export function setupPlan(
  repo: Repository,
  values: Values,
  tree: Tree | undefined,
  commit: string,
  install: boolean,
  out: Output,
) {
  if (!tree) return projectAtRevision(repo.main, commit).postCreateCommands ?? [];
  if (git(tree.path, ["diff", "--name-only", tree.head, commit, "--", ".worktree.json"]))
    out.line("│  Project settings changed. Review .worktree.json before running setup manually.");
  if (!install || !values.installDependenciesOnSync) return [];
  return steps(
    {
      repo,
      tree,
      commit,
      settings: {
        ...values,
        baseBranch: values.baseBranch ?? undefined,
        noTicketLabel: values.noTicketLabel ?? undefined,
      },
    },
    { commands: false, dryRun: true },
    out,
  ).commands;
}

export async function permission(
  main: string,
  commands: string[],
  out: Output,
  ask: boolean,
  preview: boolean,
  review: boolean,
  mode: "ordinary" | "internal" | "external",
  optionalEditor?: string,
  updating = false,
): Promise<{ commands: string[]; open: boolean; remember?: () => void }> {
  const trust = commandTrust(main, commands);
  const pending = commands.length > 0 && (mode !== "ordinary" || !trust.approved());
  if (preview) {
    if (commands.length) out.line("│  Setup\n" + commandList(commands));
    if (pending) out.line("│  Command approval required.");
    return { commands: [], open: false };
  }
  if (!ask && pending)
    throw new Error("Command approval required. Run interactively or use --no-setup.");
  if (mode === "external") {
    if (ask && (commands.length || optionalEditor))
      return selectCommands(commands, true, optionalEditor);
    return { commands: [], open: false };
  }
  let remember = false;
  if (pending || (review && commands.length))
    commands = await approve(
      commands,
      mode === "ordinary"
        ? () => {
            remember = true;
          }
        : undefined,
      updating,
      !pending,
    );
  return { commands, open: true, remember: remember ? trust.remember : undefined };
}
