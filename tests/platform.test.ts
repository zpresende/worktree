import { expect, test, spyOn } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { editorArguments } from "../src/utils/editor";
import { requireBash } from "../src/utils/requirements";
import { env, home, git, repo, trees, run, setupCheckout } from "./checkout";

setupCheckout();

test("Git version checks precede repository operations and exempt standalone commands", () => {
  writeFileSync(
    join(home, "git"),
    `#!/bin/sh
if [ "$1" = "--version" ]; then echo "$VERSION"; exit 0; fi
echo "unexpected git invocation" >&2
exit 1
`,
    { mode: 0o755 },
  );
  env.VERSION = "git version 2.44.9";
  expect(run(["new", "feature", "Search"], 1).stderr).toContain("Git 2.45 or later");
  expect(run(["--version"]).stdout).toMatch(/^\d+\./);
  run(["new", "--help"]);
  run(["config", "--global"]);
  env.VERSION = "unexpected output";
  expect(run(["config"], 1).stderr).toContain("Cannot determine the Git version");
});

test("Bash errors explain how to skip each optional task", () => {
  const which = spyOn(Bun, "which").mockReturnValue(null);
  try {
    expect(() => requireBash()).toThrow("--no-setup");
    expect(() => requireBash("--no-install --no-commands")).toThrow("--no-install --no-commands");
    expect(() => requireBash("--no-resolve-lockfiles")).toThrow("--no-resolve-lockfiles");
  } finally {
    which.mockRestore();
  }
});

test("editor arguments preserve literal data without shell expansion", () => {
  expect(editorArguments(`"/a/b's app" --title='a "quote"' ''`)).toEqual([
    "/a/b's app",
    '--title=a "quote"',
    "",
  ]);
  expect(editorArguments(String.raw`some\ editor "${"$HOME"}" '$(touch file)'`)).toEqual([
    "some editor",
    "$HOME",
    "$(touch file)",
  ]);
  expect(editorArguments('bad "quote')).toEqual([]);
});

test("a missing system Bash stops creation and sync before checkout changes", () => {
  // Override executable discovery only in the isolated source process.
  const preload = join(home, "no-bash.js");
  writeFileSync(
    preload,
    `
    const which = Bun.which;
    Bun.which = (name,options) => name === "/bin/bash" ? null : which(name, options);
    const {commandTrust} = await import(${JSON.stringify(resolve(import.meta.dir, "../src/config/trust.ts"))});
    commandTrust(process.cwd(),["echo created"]).remember();
  `,
  );
  const cli = resolve(import.meta.dir, "../src/cli.ts");
  function withoutBash(args: string[], status = 1) {
    const child = Bun.spawnSync(
      [process.execPath, "--no-env-file", "--preload", preload, cli, ...args],
      { cwd: repo, env, stdin: "ignore" },
    );
    if (child.exitCode !== status)
      throw new Error(child.stdout.toString() + child.stderr.toString());
    return child.stderr.toString();
  }
  writeFileSync(
    join(repo, ".worktree.json"),
    JSON.stringify({
      baseBranch: "main",
      postCreateCommands: ["echo created"],
      openInEditor: false,
    }),
  );
  git("add", ".worktree.json");
  git("commit", "-qm", "project");
  const original = git("rev-parse", "HEAD");
  git("branch", "existing");
  expect(withoutBash(["new", "feature", "Test"])).toContain("--no-setup");
  expect(withoutBash(["add", "existing"])).toContain("--no-setup");
  expect(existsSync(trees)).toBeFalse();
  expect(git("branch", "--list", "feature/test")).toBe("");
  withoutBash(["new", "feature", "Test", "--no-setup"], 0);
  writeFileSync(
    join(repo, ".worktree.json"),
    JSON.stringify({ postSyncCommands: ["echo synced"] }),
  );
  git("commit", "-qam", "configure sync");
  expect(withoutBash(["sync", "feature/test"])).toContain("--no-commands");
  expect(git("rev-parse", "feature/test")).toBe(original);
  withoutBash(["sync", "feature/test", "--no-commands", "--no-install"], 0);
  expect(git("rev-parse", "feature/test")).toBe(git("rev-parse", "main"));
}, 30000);
