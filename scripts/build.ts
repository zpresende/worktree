import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");
mkdirSync(dist, { recursive: true });

// Isolate compiler scratch files and replace only a successful build.
const scratch = mkdtempSync(join(dist, ".build-"));
try {
  const result = Bun.spawnSync(
    [
      process.execPath,
      "build",
      join(root, "src/cli.ts"),
      "--compile",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      "--outfile",
      "worktree",
    ],
    { cwd: scratch, stdout: "inherit", stderr: "inherit" },
  );
  if (!result.success) throw new Error("Bun compilation failed");
  renameSync(join(scratch, "worktree"), join(dist, "worktree"));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
