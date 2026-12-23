import { expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { projectConfig } from "../src/config/schema";
import { config, git, home, repo, run, setupCheckout, trees } from "./checkout";

setupCheckout();

function commitSettings(settings: object) {
  config(settings);
  git("add", ".worktree.json");
  git("commit", "-qm", "settings");
}

test("missing tracked settings stop operations before removal can change scope", () => {
  git("worktree", "add", "-qb", "keep", join(trees, "keep"));
  commitSettings({ worktreeDirectory: "../different" });
  rmSync(join(repo, ".worktree.json"));
  for (const args of [
    ["remove", "--all", "--yes"],
    ["config"],
    ["setup", "--no-open"],
    ["sync", "-n"],
    ["new", "fix", "test", "-n"],
  ]) {
    expect(run(args, 2).stderr).toContain("Missing tracked configuration");
  }
  expect(existsSync(join(trees, "keep", ".git"))).toBeTrue();
  expect(git("branch", "--list", "keep")).toContain("keep");
  run(["config", "--global"]);
});

test("a missing linked configuration cannot inherit the personal file", () => {
  git("switch", "-qc", "topic");
  commitSettings({ ticketPrefix: "TEAM" });
  git("switch", "-q", "main");
  config({ ticketPrefix: "PERSONAL" });
  const linked = join(home, "linked");
  git("worktree", "add", "-q", linked, "topic");
  rmSync(join(linked, ".worktree.json"));
  expect(run(["config"], 2, linked).stderr).toContain("Missing tracked");
  expect(run(["sync", "topic", "-n"], 2).stderr).toContain("Missing tracked");
});

test("ticketless matching never captures a full ID from another project", () => {
  config({ ticketPrefix: "DEV", noTicketLabel: "acme", baseBranch: "main" });
  const ticket = "feature/ACME-123-search";
  const plain = "fix/acme-other";
  git("branch", ticket);
  git("branch", plain);
  expect(run(["add", "no-ticket", "--print-path"]).stdout.trim()).toBe(join(trees, plain));
  const path = run(["add", "ACME-123", "--print-path"]).stdout.trim();
  expect(path).toBe(join(trees, ticket));
  expect(run(["open", "no-jira", "--print-path"]).stdout.trim()).toBe(join(trees, plain));
  const removal = run(["remove", "no-ticket", "-n"]).stdout;
  expect(removal).toContain(plain);
  expect(removal).not.toContain(ticket);
  expect(run(["sync", "no-ticket", "-n"]).stdout).toContain(plain);
  expect(run(["new", "fix", "ACME-123", "More", "-n"]).stderr).toContain(ticket);
  writeFileSync(join(path, "file"), "ok");
  git("-C", path, "add", "file");
  expect(run(["commit", "Add search", "-n"], 0, path).stdout).toContain(
    "feat(ACME-123): Add search",
  );
  expect(run(["new", "fix", "no-ticket", "123 results", "-n"], 2).stderr).toContain(
    "form a ticket ID",
  );
});

test("effective validation rejects ambiguous labels, duplicate types and invalid refs", () => {
  for (const settings of [
    { ticketPrefix: "ACME", noTicketLabel: "acme" },
    { noTicketLabel: "ABC-1" },
    { worktreeDirectory: "bad\n" },
    { noTicketLabel: "ABC-1-text" },
    { branchTypes: ["fix", "fix"] },
    { commitTypes: ["feat", "feat"] },
    ...["HEAD", "bad..ref", "bad.lock", "a//b", "a@{b", "main~1"].map((baseBranch) => ({
      baseBranch,
    })),
  ])
    expect(projectConfig.safeParse(settings).success).toBeFalse();
  config({
    ticketPrefix: "ACME",
    noTicketLabel: "acme",
    branchTypes: ["fix", "fix"],
    commitTypes: ["fix", "fix"],
    baseBranch: "HEAD",
  });
  const { stderr, stdout } = run(["config"]);
  for (const key of ["noTicketLabel", "branchTypes", "commitTypes", "baseBranch"])
    expect(stderr).toContain('"' + key + '"');
  expect(stdout).toMatch(/ticketPrefix +ACME +Project/);
  expect(stdout).toMatch(/noTicketLabel +Not set +Default/);
  expect(run(["remove", "--all", "-n"], 2).stderr).toContain("noTicketLabel");
});

test("local detection is explained and HEAD remains an explicit creation choice", () => {
  const local = run(["config"]).stdout;
  expect(local).toMatch(/baseBranch +main +Detected/);
  expect(local).toContain("Local fallback for new and remove only");
  expect(run(["sync", "-n"], 1).stderr).toContain("Could not determine");
  expect(run(["new", "fix", "Test", "--base", "HEAD", "-n"]).stdout).toContain("HEAD");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  expect(run(["config"]).stdout).not.toContain("Local fallback");
  config({ baseBranch: "refs/heads/main" });
  expect(run(["config"]).stdout).toMatch(/baseBranch +refs\/heads\/main +Project/);
});

test("global and project maps merge per key and warn only about excluded targets", () => {
  const dir = join(home, ".config/worktree");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "config.json"),
    JSON.stringify({
      commitTypeMap: { feature: "build", task: "docs" },
      maxCommitSubjectLength: null,
    }),
  );
  config({
    commitTypes: ["test", "fix", "chore"],
    commitTypeMap: { feature: "test" },
    noTicketLabel: null,
  });
  const { stdout, stderr } = run(["config"]);
  expect(stderr).toContain("task → docs");
  expect(stderr).not.toContain("feature");
  expect(stdout).toMatch(/feature → test +Project/);
  expect(stdout).toMatch(/task → docs +Global/);
  expect(stdout).toMatch(/maxCommitSubjectLength +Disabled +Global/);
  expect(stdout).toMatch(/noTicketLabel +Not set +Project/);
  expect(run(["config", "--global"]).stderr).toBe("");
});

test("new, add and bulk removal resolve the same home template from linked checkouts", () => {
  config({ worktreeDirectory: "~/trees/{repo}" });
  const root = join(home, "trees", basename(repo));
  const first = run(["new", "fix", "Example", "--print-path"]).stdout.trim();
  expect(first).toBe(join(root, "fix/example"));
  git("branch", "feature/other");
  expect(run(["add", "feature/other", "--print-path"], 0, first).stdout.trim()).toBe(
    join(root, "feature/other"),
  );
  const preview = run(["remove", "--all", "-n"]).stdout;
  expect(preview).toContain("feature/other");
  expect(preview).toContain("fix/example");
  expect(existsSync(join(repo, "~"))).toBeFalse();
});

test("unsafe roots and symlinked type directories are refused before writes", () => {
  symlinkSync(home, join(repo, "redirect"));
  git("branch", "fix/other");
  for (const worktreeDirectory of ["redirect/trees", ".git/worktrees"]) {
    config({ worktreeDirectory });
    for (const args of [
      ["new", "fix", "test"],
      ["add", "fix/other"],
      ["remove", "--all", "-n"],
    ])
      expect(run(args, 2).stderr).toContain('"worktreeDirectory"');
  }
  config({});
  mkdirSync(trees);
  symlinkSync(home, join(trees, "fix"));
  for (const args of [
    ["new", "fix", "test"],
    ["add", "fix/other"],
  ])
    expect(run(args, 1).stderr).toContain("symlink");
  expect(existsSync(join(home, "test"))).toBeFalse();
});

test("add uses the whole target file and reports invalid keys at the selected revision", () => {
  git("branch", "plain");
  git("switch", "-qc", "configured");
  commitSettings({ ticketPrefix: "TEAM" });
  git("switch", "-qc", "broken");
  commitSettings({ commitTypes: [] });
  const rev = git("rev-parse", "HEAD").slice(0, 8);
  git("switch", "-q", "main");
  config({ postCreateCommands: ["touch personal"] });
  expect(run(["add", "plain", "-n"]).stdout).toContain("touch personal");
  expect(run(["add", "configured", "-n"]).stdout).not.toContain("touch personal");
  const path = run(["add", "configured", "--print-path"]).stdout.trim();
  expect(run(["config"], 0, path).stdout).toMatch(/postCreateCommands +0 commands/);
  const error = run(["add", "broken", "-n"], 2).stderr;
  expect(error).toContain(rev + ":.worktree.json");
  expect(error).toContain('"commitTypes"');
});

test("sync previews incoming settings, removals and ambiguous merges without running commands", () => {
  git("branch", "topic");
  commitSettings({ postSyncCommands: ["touch incoming"] });
  git("switch", "-q", "topic");
  const preview = () => run(["sync", "--base", "main", "-n"]);
  const { stdout } = preview();
  expect(stdout).toContain("touch incoming");
  expect(stdout).toContain("Command approval required");
  expect(existsSync(join(repo, "incoming"))).toBeFalse();
  expect(existsSync(join(repo, ".worktree.json"))).toBeFalse();
  commitSettings({ postSyncCommands: ["touch local"] });
  expect(preview().stderr).toContain("Both branches changed .worktree.json");
  git("switch", "-q", "main");
  git("switch", "-qc", "delete");
  git("rm", "-q", ".worktree.json");
  git("commit", "-qm", "remove settings");
  git("switch", "-q", "main");
  expect(run(["sync", "--base", "delete", "-n"]).stdout).toMatch(/Post-sync +0 commands/);
});

test("incoming settings are validated by key and revision before previewing commands", () => {
  git("branch", "topic");
  commitSettings({ postSyncCommands: "invalid" });
  const rev = git("rev-parse", "HEAD").slice(0, 8);
  git("switch", "-q", "topic");
  const { stderr } = run(["sync", "--base", "main", "-n"], 2);
  expect(stderr).toContain(rev + ":.worktree.json");
  expect(stderr).toContain('"postSyncCommands"');
  expect(existsSync(join(repo, ".worktree.json"))).toBeFalse();
});

test("fast-forward command approval matches the preview and remains required", () => {
  git("branch", "topic");
  commitSettings({ postSyncCommands: ["touch unapproved"] });
  git("switch", "-q", "topic");
  expect(run(["sync", "--base", "main", "-n"]).stdout).toContain("touch unapproved");
  expect(run(["sync", "--base", "main"], 3).stderr).toContain("approval");
  expect(existsSync(join(repo, "unapproved"))).toBeFalse();
  expect(run(["config"]).stdout).toMatch(/postSyncCommands +1 command +Project/);
});
