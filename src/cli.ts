import { requireGit } from "./utils/requirements";
import { registerAdd } from "./commands/add";
import { registerCd } from "./commands/cd";
import { registerShellInit } from "./commands/shell-init";
import { registerOpen } from "./commands/open";
import { registerCommit } from "./commands/commit";
import { registerSync } from "./commands/sync";
import { registerNew } from "./commands/new";
import { registerRemove } from "./commands/remove";
import { Command } from "commander";
import license from "../LICENSE" with { type: "text" };
import { version } from "../package.json";
import { config } from "./commands/config";
import { setup } from "./commands/setup";
import { diagnostic, reportFailure, usageHint } from "./utils/cli";
import { beginPreview } from "./utils/git";
import { isolateGitEnvironment } from "./utils/safety";

isolateGitEnvironment();

const program = new Command()
  .name("worktree")
  .version(version)
  .option("--license", "Show the Worktree license")
  .on("option:license", () => {
    process.stdout.write(license);
    process.exit(0);
  })
  .configureOutput({
    outputError: (message, write) => write(diagnostic(message.replace(/^error: /, ""))),
  })
  .exitOverride((error) => process.exit(error.exitCode === 0 ? 0 : 2))
  .hook("preAction", (_, command) => {
    if (command.name() === "shell-init") return;
    if (!command.opts().global) requireGit();
    if (command.opts().dryRun || command.name() === "cd") beginPreview();
  })
  .description("Manage Git worktrees and commit changes");
registerNew(program);
registerAdd(program);
registerOpen(program);
registerCd(program);
registerShellInit(program);
registerRemove(program);
registerSync(program);
registerCommit(program);
program
  .command("config")
  .description("Show effective settings and where they come from")
  .option("--global", "Show global preferences and their defaults only")
  .addHelpText("after", "\nExamples:\n  worktree config\n  worktree config --global")
  .action(config);
program
  .command("setup")
  .description("Create a configuration or open the existing file")
  .option("--global", "Set default preferences for all projects")
  .option("--no-open", "Keep configuration files closed after setup")
  .addHelpText(
    "after",
    "\nExamples:\n  worktree setup\n  worktree setup --global\n  worktree setup --no-open",
  )
  .action(setup);

for (const command of [program, ...program.commands]) {
  command.showHelpAfterError(usageHint(command.name()));
}

try {
  if (process.argv.length === 2) program.outputHelp();
  else await program.parseAsync();
} catch (error) {
  reportFailure(process.argv[2] ?? "worktree", error);
}
