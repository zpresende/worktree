import { expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  config,
  env,
  git,
  home,
  publish,
  remote,
  repo,
  run,
  setupCheckout,
  terminal,
  trees,
  url,
} from "./checkout";

setupCheckout();

const commands = [
  "new",
  "add",
  "open",
  "cd",
  "remove",
  "sync",
  "commit",
  "setup",
  "config",
  "shell-init",
];
test("help is successful on stdout and every command has examples", () => {
  const help = run([], 0, home);
  expect(help.stderr).toBe("");
  expect(help.stdout).toBe(run(["--help"], 0, home).stdout);
  for (const command of commands) {
    const result = run([command, "--help"], 0, home);
    expect(result.stdout).toContain("Examples:");
    expect(result.stderr).toBe("");
  }
});

test("usage errors have a consistent status, symbol and command-specific hint", () => {
  for (const args of [[], ...commands.map((name) => [name])]) {
    const result = run([...args, "--unknown"], 2, home);
    expect(result.stdout).toBe("");
    expect(result.stderr).toStartWith("✗  ");
    expect(result.stderr).toContain(["Run worktree", ...args, "--help for usage."].join(" "));
  }
  for (const args of [["sync", "-mrn"], ["commit", "--all", "--staged"], ["open"]]) {
    const { stderr } = run(args, 2);
    expect(stderr).toStartWith("✗  ");
    expect(stderr).toContain("Run worktree " + args[0] + " --help for usage.");
  }
});

test("mixed and repeated PR flags never select the last review", () => {
  remote();
  const head = publish();
  run(["add", "-p", "456", "--no-open"]);
  for (const command of ["add", "open", "cd", "remove", "rm"]) {
    const extra = command === "remove" || command === "rm" ? ["-y"] : [];
    const result = run([command, "-p", "1", "--pr=456", ...extra], 2);
    expect(result.stderr).toContain("Specify --pr only once");
  }
  expect(git("rev-parse", "pr/456")).toBe(head);
  expect(existsSync(join(trees, "pr/456/.git"))).toBeTrue();
  expect(existsSync(join(home, "opened"))).toBeFalse();
});

test("renamed reviews can be located, updated and removed by number or URL", () => {
  remote();
  publish();
  run(["add", url, "--no-open"]);
  const dir = join(trees, "pr/456");
  const branch = "review/search.v2";
  git("-C", dir, "branch", "-m", branch);
  expect(run(["open", "-p", "456", "--print-path"]).stdout).toBe(dir + "\n");
  expect(run(["sync", branch, "-n"], 1).stderr).toContain("worktree add --pr 456");
  expect(run(["add", "-p", "456", "-n"]).stdout).toContain(branch);
  const latest = publish();
  run(["add", url, "--update", "--no-open"]);
  expect(git("rev-parse", branch)).toBe(latest);
  expect(git("branch", "--list", "pr/456")).toBe("");
  expect(run(["rm", url, "-n"]).stdout).toContain("GitHub PR #456");
  git("-C", dir, "commit", "--allow-empty", "-qm", "local work");
  expect(run(["rm", "-p", "456", "-n"]).stdout).toContain("local work");
  run(["rm", "-p", "456", "-y"], 1);
  run(["rm", "-p", "456", "-ky"]);
  expect(existsSync(dir)).toBeFalse();
  expect(git("branch", "--list", branch)).toContain(branch);
});

test("ambiguous PR metadata blocks all PR selectors before changes", () => {
  remote();
  publish();
  run(["add", url, "--no-open"]);
  git("branch", "-c", "pr/456", "copy");
  for (const command of ["add", "open", "cd", "remove"]) {
    expect(run([command, url, "-n"], 1).stderr).toContain("Multiple branches claim PR #456");
  }
  expect(existsSync(join(trees, "pr/456/.git"))).toBeTrue();
});

test("previews avoid external Git filters in linked checkouts and PR fast-forwards", () => {
  remote();
  writeFileSync(join(repo, "tracked"), "before");
  git("add", "tracked");
  const first = publish();
  run(["add", url, "--no-open"]);
  const regular = join(trees, "topic");
  git("worktree", "add", "-qb", "topic", regular);
  const review = join(trees, "pr/456");
  const next = publish();
  git(
    "update-ref",
    "refs/worktree-reviews/" + Buffer.from("github.com/acme/shop").toString("hex") + "/456",
    next,
  );
  writeFileSync(join(repo, ".git/info/attributes"), "tracked filter=audit\n");
  git("config", "filter.audit.clean", 'touch "$HOME/filtered"; cat');
  git("config", "filter.audit.required", "true");
  for (const dir of [regular, review]) writeFileSync(join(dir, "tracked"), "edited");
  expect(run(["remove", "topic", "-n"]).stdout).toContain("tracked");
  expect(run(["sync", "topic", "-n"], 1).stderr).toContain("Uncommitted changes");
  expect(run(["add", url, "-n"], 1).stderr).toContain("Uncommitted changes");
  expect(existsSync(join(home, "filtered"))).toBeFalse();
  expect(git("rev-parse", "pr/456")).toBe(first);
  git("-C", regular, "status", "--porcelain");
  expect(existsSync(join(home, "filtered"))).toBeTrue();
});

test("directory editor plans show unsupported and unverified windows without launching", () => {
  git("branch", "topic");
  const calls = [
    ["new", "fix", "Example"],
    ["add", "topic"],
    ["open", "."],
  ];
  for (const args of calls) {
    const preview = run([...args, "--new-window", "-n"]);
    expect(preview.stdout).toContain("Editor's default");
    expect(preview.stderr).toContain("Window selection is unavailable");
  }
  env.EDITOR = join(home, "zed");
  writeFileSync(env.EDITOR, '#!/bin/sh\ntouch "$HOME/probed"\n', { mode: 0o755 });
  for (const args of calls) {
    expect(run([...args, "--reuse-window", "-n"]).stdout).toContain("support unverified");
  }
  expect(existsSync(join(home, "probed"))).toBeFalse();
  expect(existsSync(join(home, "opened"))).toBeFalse();
  delete env.EDITOR;
  expect(run(["config"]).stdout).toContain("auto (No editor detected)");
  for (const args of calls) {
    expect(run([...args, "-e", "auto", "-n"], 1).stderr).toContain("No editor is available");
    expect(run([...args, "-e", "unknown", "-n"], 2).stderr).toContain("Choose an editor");
  }
});

test("interruptions identify the operation before worktree creation", async () => {
  config({ ticketPrefix: "ACME" });
  const text = await terminal(["new", "feature"], [["Ticket number", "\x03"]], 130);
  expect(text).toContain("Worktree creation interrupted.");
  expect(existsSync(trees)).toBeFalse();
});

test("Ctrl+C does not wait for a detached process holding the setup output pipe", async () => {
  // The helper inherits stdout and outlives the setup shell. Release it after
  // the CLI exits, with a bounded fallback so a regression cannot hang the test.
  writeFileSync(
    join(home, "hold.js"),
    `
    import {spawn} from "node:child_process";
    spawn("/bin/sh", ["-c", 'for i in 1 2 3 4 5; do [ -f "$HOME/released" ] || [ ! -d "$HOME" ] && exit 0; sleep 1; done; touch "$HOME/timed-out"'], {
      detached: true, stdio: ["ignore", "inherit", "inherit"]
    });
    console.log("holding-output");
    setInterval(() => {}, 1000);
  `,
  );
  env.TEST_BUN = process.execPath;
  config({ postCreateCommands: ['"$TEST_BUN" "$HOME/hold.js"', "touch wrong"] });
  try {
    const output = await terminal(
      ["new", "fix", "Interrupt setup", "-v", "--no-open"],
      [
        ["Run these commands in the new worktree?", "\x1b[B\x1b[B\r"],
        ["holding-output", "\x03"],
      ],
      130,
    );
    expect(output).toContain("Worktree creation interrupted.");
    expect(existsSync(join(home, "timed-out"))).toBeFalse();
    expect(existsSync(join(trees, "fix/interrupt-setup/wrong"))).toBeFalse();
  } finally {
    writeFileSync(join(home, "released"), "");
  }
});
