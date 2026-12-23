import { registerAdd } from "./commands/add";
import { registerOpen } from "./commands/open";
import { registerCommit } from "./commands/commit";
import { registerSync } from "./commands/sync";
import { registerNew } from "./commands/new";
import { registerRemove } from "./commands/remove";
import { Command } from "commander";
import { version } from "../package.json";
import { config } from "./commands/config";
import { setup } from "./commands/setup";
import { Cancelled } from "./prompts/setup";

const program = new Command()
  .name("worktree")
  .version(version)
  .description("Manage Git worktrees and commit changes");
registerNew(program);
registerAdd(program);
registerOpen(program);
registerRemove(program);
registerSync(program);
registerCommit(program);
program
  .command("config")
  .description("Show effective settings and where they come from")
  .option("--global", "Show global preferences and their defaults only")
  .action(config);
program
  .command("setup")
  .description("Create a configuration or open the existing file")
  .option("--global", "Set default preferences for all projects")
  .option("--no-open", "Keep configuration files closed after setup")
  .action(setup);

try {
  await program.parseAsync();
} catch (error) {
  if (error instanceof Cancelled) {
    console.error("Cancelled. No changes made.");
    process.exitCode = 130;
  } else {
    console.error("worktree:", error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
