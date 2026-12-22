import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

function fingerprint(data: unknown) {
  return createHash("sha256").update(JSON.stringify(data)).digest("hex");
}

// Keep creation trust separate from the different sync plans in a checkout family. A fresh clone at
// the same path must not inherit the previous repository's approval.
export function commandTrust(
  main: string,
  commands: string[],
  purpose: "create" | "sync" | "repair" = "create",
) {
  const stat = statSync(join(main, ".git"));
  const id = fingerprint([main, stat.dev, stat.ino, stat.birthtimeMs]);
  const dir = join(homedir(), ".config", "worktree", "trust");
  const file = join(
    dir,
    purpose === "create" ? id : [id, purpose, fingerprint(commands)].join("-"),
  );
  const digest = fingerprint(commands);
  return {
    approved() {
      try {
        return readFileSync(file, "utf8") === digest;
      } catch {
        return false;
      }
    },
    remember() {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      const tmp = join(dir, randomUUID());
      writeFileSync(tmp, digest, { flag: "wx", mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}
