import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  env,
  git,
  home,
  publish,
  read,
  remote,
  repo,
  run,
  setupCheckout,
  trees,
  url,
} from "./checkout";

setupCheckout();

function commit(name: string, value: string) {
  writeFileSync(join(repo, name), value);
  git("add", "-f", "--", name);
  git("commit", "-qm", "change " + name);
}

function linked(branch = "topic") {
  const dir = join(trees, branch);
  git("worktree", "add", "-qb", branch, dir);
  return dir;
}

function hook(body: string) {
  writeFileSync(join(repo, ".git/hooks/post-checkout"), "#!/bin/sh\n" + body + "\n", {
    mode: 0o755,
  });
}

test("removal sees changes staged only in the target despite an inherited index", () => {
  commit("tracked", "base");
  const dir = linked();
  writeFileSync(join(dir, "tracked"), "staged");
  git("-C", dir, "add", "tracked");
  writeFileSync(join(dir, "tracked"), "base");
  env.GIT_INDEX_FILE = join(repo, ".git/index");
  expect(run(["remove", "topic", "-n"]).stdout).toContain("Uncommitted changes");
  expect(run(["remove", "topic", "-y"], 1).stderr).toContain("Uncommitted changes");
  delete env.GIT_INDEX_FILE;
  expect(git("-C", dir, "show", ":tracked")).toBe("staged");
});

test("sync uses the target index for writes and ignores inherited Git discovery overrides", () => {
  commit("tracked", "base");
  const dir = linked();
  commit("tracked", "updated");
  git("read-tree", "HEAD~1");
  const index = join(repo, ".git/index");
  const staged = readFileSync(index);
  Object.assign(env, {
    GIT_INDEX_FILE: index,
    GIT_DIR: join(home, "absent"),
    GIT_COMMON_DIR: join(home, "absent"),
    GIT_WORK_TREE: home,
    GIT_OBJECT_DIRECTORY: join(home, "absent"),
  });
  run(["sync", "topic", "--base", "main"]);
  for (const key of [
    "GIT_INDEX_FILE",
    "GIT_DIR",
    "GIT_COMMON_DIR",
    "GIT_WORK_TREE",
    "GIT_OBJECT_DIRECTORY",
  ])
    delete env[key];
  expect(readFileSync(index)).toEqual(staged);
  expect(read(join(dir, "tracked"))).toBe("updated");
  expect(git("-C", dir, "status", "--porcelain")).toBe("");
});

test("generated output with an independent repository survives bulk and forced removal", () => {
  commit(".gitignore", "dist/\nnode_modules/\n");
  const dir = linked();
  const inner = join(dir, "dist/site");
  mkdirSync(inner, { recursive: true });
  git("-C", inner, "init", "-qb", "only");
  git("-C", inner, "commit", "-qm", "private", "--allow-empty");
  const before = git("-C", inner, "rev-parse", "HEAD");
  for (const flags of [
    ["--all", "-n"],
    ["--all", "-y"],
    ["topic", "-fy"],
  ]) {
    expect(run(["remove", ...flags], flags.includes("topic") ? 1 : 0).stderr).toContain(
      "Nested Git repository",
    );
  }
  expect(git("-C", inner, "rev-parse", "HEAD")).toBe(before);
  const clean = linked("clean");
  mkdirSync(join(clean, "node_modules"));
  symlinkSync(inner, join(clean, "node_modules/link"));
  run(["remove", "clean", "-y"]);
  expect(existsSync(clean)).toBeFalse();
  expect(git("-C", inner, "rev-parse", "HEAD")).toBe(before);
});

test("rebase never enters a nested repository hidden by an ignored directory", () => {
  commit(".gitignore", "other/\n");
  const dir = linked();
  const inner = join(dir, "other");
  mkdirSync(inner);
  git("-C", inner, "init", "-qb", "mine");
  writeFileSync(join(inner, "mine"), "private changes");
  git("-C", dir, "commit", "-qm", "local", "--allow-empty");
  const tip = git("rev-parse", "topic");
  mkdirSync(join(repo, "other"));
  commit("other/mine", "incoming");
  for (const flags of [["-n"], []]) {
    expect(run(["sync", "topic", "--base", "main", "--rebase", ...flags], 1).stderr).toContain(
      "Nested Git repository",
    );
  }
  expect(git("rev-parse", "topic")).toBe(tip);
  expect(read(join(inner, "mine"))).toBe("private changes");
});

test("a failed post-checkout hook leaves a PR protected until explicitly reviewed", () => {
  remote();
  const head = publish();
  env.META = JSON.stringify({
    headRefOid: head,
    isCrossRepository: false,
    headRepositoryOwner: { login: "acme" },
    headRepository: { name: "shop" },
  });
  hook("exit 1");
  run(["add", url, "--no-open"], 3);
  expect(git("config", "branch.pr/456.worktreePrNumber")).toBe("456");
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(head);
  expect(run(["open", "pr/456"], 1).stderr).toContain("Confirmation required");
  expect(existsSync(join(home, "opened"))).toBeFalse();
  expect(run(["sync", "pr/456", "-n", "--base", "main"], 1).stderr).toContain("PR review");
  expect(run(["sync", "--all", "-n"]).stdout).toContain("Excluded pr/456");
});

test("incomplete PR identity cannot be opened or synchronized as an ordinary checkout", () => {
  linked("pr/456");
  git("config", "branch.pr/456.worktreePrNumber", "456");
  expect(run(["open", "pr/456"], 1).stderr).toContain("Incomplete");
  expect(run(["sync", "pr/456", "-n"], 1).stderr).toContain("Incomplete");
  expect(run(["remove", "pr/456", "-fy"], 1).stderr).toContain("Incomplete");
  expect(existsSync(join(trees, "pr/456/.git"))).toBeTrue();
  expect(existsSync(join(home, "opened"))).toBeFalse();
});

test("new requires the fetched remote base and allows deliberate cached creation", () => {
  const upstream = join(home, "remote");
  git("clone", "-q", "--bare", repo, upstream);
  git("remote", "add", "origin", upstream);
  git("-C", upstream, "branch", "old");
  git("fetch", "-q", "origin");
  git("-C", upstream, "branch", "-D", "old");
  const args = ["new", "fix", "Example", "--base", "origin/old", "--no-open"];
  expect(run(args, 1).stderr).toContain("--no-fetch");
  expect(git("branch", "--list", "fix/example")).toBe("");
  expect(existsSync(trees)).toBeFalse();
  expect(run([...args, "--no-fetch"]).stderr).toContain("cached");
  expect(git("rev-parse", "fix/example")).toBe(git("rev-parse", "origin/old"));
  run(["new", "fix", "verified", "--base", "origin/main", "--no-open"]);
});

test("a failed smudge filter reports the surviving branch without claiming a checkout", () => {
  commit("tracked", "content");
  commit(".gitattributes", "tracked filter=broken\n");
  git("config", "filter.broken.smudge", "false");
  git("config", "filter.broken.required", "true");
  const { stdout, stderr } = run(["new", "fix", "broken", "--print-path"], 3);
  expect(stdout).toBe("");
  expect(stderr).toContain("Local branch fix/broken remains");
  expect(stderr).not.toContain("cd ");
  expect(git("rev-parse", "fix/broken")).toBe(git("rev-parse", "main"));
  expect(existsSync(join(trees, "fix/broken"))).toBeFalse();
});

for (const action of ["switch -q --detach HEAD", "commit -qm moved --allow-empty"]) {
  test("new rejects a post-checkout hook that changes the checkout with " + action, () => {
    hook("git -c core.hooksPath=/dev/null " + action);
    const { stdout, stderr } = run(["new", "fix", "unexpected", "--open", "--print-path"], 3);
    expect(stderr).toContain("Unexpected checkout");
    expect(stdout).toBe("");
    expect(existsSync(join(home, "opened"))).toBeFalse();
    expect(existsSync(join(trees, "fix/unexpected/.git"))).toBeTrue();
  });
}

for (const flag of ["--assume-unchanged", "--skip-worktree"]) {
  test("sync, removal and commit refuse hidden index entries " + flag, () => {
    commit("tracked", "base");
    const dir = linked();
    git("-C", dir, "update-index", flag, "tracked");
    writeFileSync(join(dir, "tracked"), "private");
    commit("tracked", "incoming");
    for (const args of [
      ["sync", "topic", "--base", "main", "-n"],
      ["sync", "topic", "--base", "main"],
      ["remove", "topic", "-fy"],
    ])
      expect(run(args, 1).stderr).toContain("git ls-files -v");
    expect(run(["commit", "-an", "fix", "example"], 1, dir).stderr).toContain("git ls-files -v");
    expect(read(join(dir, "tracked"))).toBe("private");
  });
}

test("commit previews preserve split-index contents, staging and working files", () => {
  commit("tracked", "base");
  git("update-index", "--split-index");
  writeFileSync(join(repo, "tracked"), "edited");
  const shared = git("rev-parse", "--shared-index-path");
  expect(shared).toBeTruthy();
  const files = [join(repo, ".git/index"), join(repo, shared), join(repo, "tracked")];
  const before = files.map((file) => readFileSync(file));
  const tip = git("rev-parse", "HEAD");
  expect(run(["commit", "-an", "fix", "test"]).stdout).toContain("tracked");
  expect(files.map((file) => readFileSync(file))).toEqual(before);
  expect(git("rev-parse", "HEAD")).toBe(tip);
});

test("remote-tracking refs without a configured remote require cached mode", () => {
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const args = ["new", "fix", "offline", "--no-open"];
  expect(run(args, 1).stderr).toContain("--no-fetch");
  expect(existsSync(trees)).toBeFalse();
  run([...args, "--no-fetch"]);
  expect(git("rev-parse", "fix/offline")).toBe(git("rev-parse", "main"));
});
