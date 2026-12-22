import { Command } from "commander";
import { version } from "../package.json";
import { setup } from "./commands/setup";
import { Cancelled } from "./prompts/setup";

const program = new Command()
  .name("worktree")
  .version(version)
  .description("Configure Git worktree preferences");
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
