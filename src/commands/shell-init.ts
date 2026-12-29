import { spawnSync } from "node:child_process";
import { realpathSync } from "node:fs";
import { basename, resolve } from "node:path";
import type { Command } from "commander";
import { UsageError } from "../new/naming";
import { quote } from "../new/output";
import integration from "../navigation.sh" with { type: "text" };

function executable() {
  const file = import.meta.path.startsWith("/$bunfs/")
    ? process.execPath
    : resolve(import.meta.dir, "../../worktree");
  // Keep the stable Homebrew symlink when it points at this exact installation.
  const installed = Bun.which("worktree");
  if (installed && installed.startsWith("/") && realpathSync(installed) === realpathSync(file))
    return installed;
  return file;
}

function invokingShell() {
  if (process.env.WORKTREE_SHELL) return process.env.WORKTREE_SHELL;
  // SHELL describes the login shell, which can differ from the current terminal.
  // Only inspect the parent for human-readable hints. Explicit initialization
  // stays independent of ps and an unknown parent gets both sets of instructions.
  const parent = spawnSync("/bin/ps", ["-p", String(process.ppid), "-o", "comm="], {
    encoding: "utf8",
    timeout: 500,
  });
  return parent.status === 0 ? basename(parent.stdout.trim()).replace(/^-/, "") : "";
}

export function instructions() {
  const shell = invokingShell();
  const cli = executable();
  const command = Bun.which("worktree") === cli || /\p{Cc}/u.test(cli) ? "worktree" : quote(cli);
  return ["zsh", "bash"]
    .filter((name) => !["bash", "zsh"].includes(shell) || name === shell)
    .map(
      (name) =>
        "Add this line to ~/." +
        name +
        'rc and restart your terminal.\n\n   eval "$(' +
        command +
        " shell-init " +
        name +
        ')"',
    )
    .join("\n\n");
}

export function setupHint() {
  if (!process.env.WORKTREE_SHELL)
    console.log("\nTo enable worktree cd, load the shell integration.\n" + instructions());
}

export function registerShellInit(program: Command) {
  program
    .command("shell-init")
    .description("Show installation instructions or print shell integration code")
    .argument("[shell]", "Supported shells: zsh, bash")
    .addHelpText(
      "after",
      '\nExamples:\n  worktree shell-init\n  eval "$(worktree shell-init zsh)"\n  eval "$(worktree shell-init bash)"',
    )
    .action((shell?: string) => {
      if (shell === undefined) return console.log(instructions());
      if (shell !== "zsh" && shell !== "bash")
        throw new UsageError("Choose zsh or bash for shell integration.");
      const cli = executable();
      if (/\p{Cc}/u.test(cli))
        throw new Error("The Worktree executable path contains control characters.");
      process.stdout.write(
        integration.replace("__SHELL__", shell).replace("__CLI__", () => quote(cli)),
      );
    });
}
