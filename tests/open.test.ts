import { beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  setupCheckout,
  home,
  repo,
  trees,
  env,
  read,
  config,
  git,
  run,
  terminal,
  enter,
  down,
  url,
  remote,
  publish,
  cli,
} from "./checkout";

setupCheckout();
let log: string, history: string;
beforeEach(() => {
  log = join(home, "launches");
  history = join(home, ".local/state/worktree");
  env.EDITOR = join(home, "zed");
  writeFileSync(
    env.EDITOR,
    [
      "#!/bin/sh",
      'if [ "$1" = "--help" ]; then echo "--new --existing"; exit 0; fi',
      'printf "%s\\n" "$*" >> "$HOME/launches"',
      'case "$*" in *broken*) exit 7;; *interrupt*) exit 130;; esac',
      'if [ -n "$CHANGE_NEXT" ]; then git -C "$CHANGE_NEXT" commit -qm changed --allow-empty; fi',
    ].join("\n") + "\n",
    { mode: 0o755 },
  );
  config({ ticketPrefix: "ACME", noTicketLabel: "unticketed", openInEditor: false });
});
function link(name: string, dir = name) {
  const path = join(home, dir);
  git("worktree", "add", "-qb", name, path);
  return path;
}
function pathOf(input: string, cwd = repo) {
  return run(["open", input, "--print-path"], 0, cwd).stdout.trimEnd();
}

test("single and exact targets preserve checkout state and ignore the selected worktree config", () => {
  const path = link("feature/ACME-123-search", "outside's dir");
  link("fix/ACME-1234-longer");
  writeFileSync(
    join(path, ".worktree.json"),
    '{"editor":"code","postCreateCommands":["touch ran"]}',
  );
  git("worktree", "lock", path);
  const before = git("worktree", "list", "--porcelain");
  expect(pathOf("123")).toBe(path);
  expect(pathOf("acme-123")).toBe(path);
  expect(run(["open", "refs/heads/feature/ACME-123-search"]).stdout).toBe(
    "✓  Opened feature/ACME-123-search in Zed\n",
  );
  expect(read(log)).toBe(path + "\n");
  expect(existsSync(join(path, "ran"))).toBeFalse();
  expect(git("worktree", "list", "--porcelain")).toBe(before);
  const other = link("ACME-123");
  expect(run(["open", "123", "--print-path"], 1).stderr).toContain("refs/heads/ACME-123");
  expect(pathOf("refs/heads/ACME-123")).toBe(other);
  const noTicket = link("fix/unticketed-title");
  expect(pathOf("no-jira")).toBe(noTicket);
  expect(pathOf("no-ticket")).toBe(noTicket);
});

test("current, main and detached paths resolve from nested directories without side effects", () => {
  git("branch", "-m", "develop");
  const path = link("main", "linked checkout");
  mkdirSync(join(path, "nested"));
  expect(pathOf("main")).toBe(path);
  expect(pathOf(".", join(path, "nested"))).toBe(path);
  git("-C", path, "switch", "-q", "--detach");
  expect(pathOf("--main", path)).toBe(repo);
  const result = run(["open", ".", "--print-path", "-nv"], 0, path);
  expect(result.stdout).toBe(path + "\n");
  expect(result.stderr).toContain("Revision");
  expect(run(["open", "-", "--print-path"], 1).stdout).toBe("");
  expect(existsSync(history)).toBeFalse();
  expect(existsSync(log)).toBeFalse();
});

test("batch launches preserve order, deduplicate and record only successes", () => {
  const a = link("first"),
    b = link("second"),
    bad = link("broken");
  run(["open", "first", "unknown"], 1);
  run(["open", "first", "second", "--reuse-window"], 2);
  expect(run(["open", "first", "second", "-nv"]).stdout).toContain("2 worktrees");
  expect(existsSync(log)).toBeFalse();
  expect(existsSync(history)).toBeFalse();
  const result = run(["open", "first", "broken", "second", "first"], 3);
  expect(result.stdout).toContain("Opened 2 of 3");
  expect(result.stderr).toContain("code 7");
  expect(read(log)).toBe([a, bad, b].map((path) => "--new " + path + "\n").join(""));
  run(["open", "broken"], 1);
  expect(pathOf("-")).toBe(b);
  expect(pathOf("-", b)).toBe(a);
  run(["open", "first", "first", "--reuse-window"]);
  expect(read(log)).toEndWith("--existing " + a + "\n");
  expect(pathOf("-")).toBe(a);
});

test("changes between launches invalidate the planned revision and interrupts stop the batch", () => {
  link("one");
  env.CHANGE_NEXT = link("two");
  expect(run(["open", "one", "two"], 3).stderr).toContain("changed after selection");
  delete env.CHANGE_NEXT;
  link("interrupt");
  run(["open", "interrupt", "two"], 130);
  expect(read(log)).not.toContain("/two");
});

test("new, add and removal update local history, recreated checkouts never inherit a visit", () => {
  run(["new", "feature", "no-ticket", "New", "--no-open", "--from-current"]);
  const first = pathOf("-");
  expect(first).toContain("feature/unticketed-new");
  git("branch", "available");
  run(["add", "available", "--no-open"]);
  const added = pathOf("-");
  expect(added).toBe(join(trees, "available"));
  run(["remove", "available", "-ky"]);
  const file = join(history, readdirSync(history)[0]!);
  expect(JSON.parse(read(file))).toHaveLength(1);
  expect(pathOf("-")).toBe(first);
  git("worktree", "add", "-q", added, "available");
  run(["open", "available"]);
  git("worktree", "remove", added);
  git("worktree", "add", "-q", added, "available");
  expect(pathOf("-")).toBe(first);
  writeFileSync(file, "broken");
  expect(run(["open", "available"]).stderr).toContain("history");
  expect(run(["open", "-", "--print-path"], 1).stdout).toBe("");
});

test("concurrent visits retain both registrations and separate clones have independent history", async () => {
  link("first");
  link("second");
  const codes = await Promise.all(
    ["first", "second"].map(
      (name) => Bun.spawn([cli, "open", name], { cwd: repo, env, stdin: "ignore" }).exited,
    ),
  );
  expect(codes).toEqual([0, 0]);
  expect(JSON.parse(read(join(history, readdirSync(history)[0]!)))).toHaveLength(2);
  const clone = join(home, "clone");
  git("clone", "-q", repo, clone);
  expect(run(["open", "-", "--print-path"], 1, clone).stdout).toBe("");
});

test("picker ranks recent activity and supports search, empty matches, cancellation and ordered checks", async () => {
  const first = link("alpha"),
    second = link("beta");
  run(["open", "beta"]);
  const output = await terminal(
    ["open"],
    [
      ["Enter to open", "zzzzzzzz"],
      ["No matching worktrees", "\x15aph" + enter],
    ],
  );
  expect(output.indexOf("beta")).toBeLessThan(output.indexOf("alpha"));
  expect(read(log)).toEndWith(first + "\n");
  await terminal(
    ["open", "-m"],
    [
      ["0 selected", " "],
      ["1 selected", "bet "],
      // A fuzzy match can include the random temporary directory name.
      ["2 selected", "\x15zzzzzzzz"],
      ["2 hidden by search", enter],
      ["Include worktrees hidden", down + enter],
    ],
  );
  expect(read(log)).toEndWith("--new " + first + "\n--new " + second + "\n");
  await terminal(["open", "-mnv"], [["Enter to preview", "\x1b"]], 130);
  await terminal(
    ["open", "--multiple"],
    [
      ["0 selected", enter],
      ["Select at least one", down + " " + enter],
    ],
  );
  expect(read(log)).toEndWith(first + "\n");
});

test("interactive ambiguity stays scoped and unavailable batches can open only the available selection", async () => {
  link("fix/ACME-123-a");
  const b = link("fix/ACME-123-b");
  link("fix/ACME-1234-c");
  const output = await terminal(["open", "123"], [["Enter to open", down + enter]]);
  expect(output).toContain("2 worktrees match");
  expect(output).not.toContain("ACME-1234-c");
  expect(read(log)).toBe(b + "\n");
  await terminal(["open", "missing", "fix/ACME-123-b"], [["Open 1 available worktree", enter]], 3);
  expect(read(log)).toBe(b + "\n" + b + "\n");
});

test("missing checkout requires explicit handoff, creates once and keeps opening failures recoverable", async () => {
  git("branch", "feature/ACME-123-search");
  run(["open", "123"], 1);
  run(["open", "123", "--dry-run"], 1);
  await terminal(["open", "123"], [["Create and open", down + enter]], 1);
  expect(existsSync(trees)).toBeFalse();
  await terminal(["open", "123", "--new-window"], [["Create and open", enter]]);
  expect(read(log)).toBe("--new " + join(trees, "feature/ACME-123-search") + "\n");
  git("branch", "broken");
  await terminal(["open", "broken"], [["Create and open", enter]], 3);
  expect(pathOf("broken")).toBe(join(trees, "broken"));
});

test("stale registrations and replaced directories never open", () => {
  const path = link("missing");
  renameSync(path, path + "-moved");
  expect(run(["open", "missing"], 1).stderr).toContain("prune --dry-run");
  symlinkSync(path + "-moved", path);
  run(["open", "missing"], 1);
  rmSync(path);
  mkdirSync(path);
  git("-C", path, "init", "-q", "-b", "missing");
  run(["open", "missing"], 1);
  expect(existsSync(log)).toBeFalse();
});

test("PR handoff verifies internal heads and local opens never contact GitHub", async () => {
  remote();
  const head = publish();
  env.META = JSON.stringify({
    headRefOid: head,
    isCrossRepository: false,
    headRepositoryOwner: { login: "acme" },
    headRepository: { name: "shop" },
  });
  await terminal(["open", url + "/files"], [["Create and open", enter]]);
  const path = join(trees, "pr/456");
  expect(read(log)).toBe(path + "\n");
  rmSync(join(home, "ssh"));
  run(["open", "--pr", "456"]);
  expect(pathOf(url)).toBe(path);
  run(["open", url.replace("acme", "other")], 1);
  expect(read(join(home, "gh.log"))).toBe("called\n");
  git("-C", path, "commit", "--allow-empty", "-qm", "local");
  expect(run(["open", "pr/456"], 1).stderr).toContain("Confirmation required");
  expect(run(["open", "-p", "456", "-n"]).stdout).toContain("cannot be verified");
  git("-C", path, "reset", "--soft", head);
  git("config", "--unset", "branch.pr/456.worktreePrSource");
  run(["open", "-"], 1);
  expect(pathOf("pr/456")).toBe(path);
});

test("fork approvals are per launch and block the entire unattended batch", async () => {
  remote();
  env.META = JSON.stringify({ headRefOid: publish(), isCrossRepository: true });
  run(["add", url, "--no-open"]);
  run(["open", ".", url], 1);
  expect(existsSync(log)).toBeFalse();
  await terminal(["open", "-p", "456"], [["Open PR #456 in Zed?", enter]], 1);
  expect(existsSync(log)).toBeFalse();
  const output = await terminal(["open", "pr/456"], [["Open PR #456 in Zed?", down + enter]]);
  expect(output).toContain("external repository");
  expect(read(log)).toBe(join(trees, "pr/456") + "\n");
  run(["open", "refs/heads/pr/456"], 1);
  run(["open", "."], 1, join(trees, "pr/456"));
});

test("ordinary pr branch is only accessible by branch name", () => {
  link("pr/456");
  run(["open", "-p", "456"], 1);
  run(["open", "pr/456"]);
});

test("renaming a fork review retains its launch approval and local PR identity", async () => {
  remote();
  env.META = JSON.stringify({ headRefOid: publish(), isCrossRepository: true });
  run(["add", url, "--no-open"]);
  const path = join(trees, "pr/456");
  git("-C", path, "branch", "-m", "review/search.v2");
  rmSync(join(home, "ssh"));
  expect(run(["open", "review/search.v2"], 1).stderr).toContain("external repository");
  expect(run(["open", ".", "-n"], 0, path).stdout).toContain("Confirmation required");
  expect(run(["open", "-", "--print-path"]).stdout).toBe(path + "\n");
  expect(pathOf(url)).toBe(path);
  run(["open", ".", "refs/heads/review/search.v2"], 1);
  expect(existsSync(log)).toBeFalse();
  await terminal(["open", "-p", "456"], [["Open PR #456 in Zed?", down + enter]]);
  expect(read(log)).toBe(path + "\n");
  git("config", "--unset", "branch.review/search.v2.worktreePrSource");
  expect(run(["open", "-"], 1).stderr).toContain("cannot be verified");
});

test("window previews report unsupported and unverified controls without running a launcher", () => {
  link("other");
  env.EDITOR = join(home, "editor");
  const batch = run(["open", "main", "other", "-nv"]);
  expect(batch.stdout).toContain("Separate windows are unavailable");
  expect(batch.stdout).toContain("confirmation");
  expect(batch.stdout).not.toContain("New window for each worktree");
  expect(run(["open", ".", "--new-window", "-n"]).stdout).toContain("Editor's default");
  expect(existsSync(join(home, "opened"))).toBeFalse();
  writeFileSync(join(home, "zed"), '#!/bin/sh\ntouch "$HOME/ran-editor"\n');
  expect(run(["open", "main", "other", "-n", "-e", "zed"]).stdout).toContain("support unverified");
  expect(existsSync(join(home, "ran-editor"))).toBeFalse();
  expect(existsSync(history)).toBeFalse();
});

test("unsupported window controls warn for one and require a decision for a batch", async () => {
  env.EDITOR = join(home, "editor");
  link("other");
  expect(run(["open", ".", "--new-window"]).stderr).toContain("unavailable");
  run(["open", ".", "other"], 1);
  await terminal(["open", ".", "other"], [["Use editor's default", enter]]);
  expect(read(join(home, "opened"))).toBe(join(home, "other"));
});

test("help and invalid options are independent of editor launching", () => {
  expect(run(["open", "--help"], 0, home).stdout).toContain("--print-path");
  run(["open"], 2);
  for (const args of [
    ["-m", "."],
    ["--main", "-p", "1"],
    ["--new-window", "--reuse-window"],
    ["-p", "0"],
    ["-p", "1", "-p", "2"],
    ["--print-path"],
    ["--print-path", ".", "."],
    ["--print-path", "--main", "-e", "auto"],
    ["--all"],
    ["--cd"],
    ["-e", "unknown", "."],
    ["https://example.org/issue/123"],
  ]) {
    expect(run(["open", ...args], 2).stdout).toBe("");
  }
  expect(existsSync(log)).toBeFalse();
});

test("the invoking editor, one-time override and host detection control each launch", () => {
  const path = link("other");
  writeFileSync(
    join(home, "code"),
    '#!/bin/sh\nif [ "$1" = "--help" ]; then echo "--new-window --reuse-window"; exit; fi\necho "code $*" >> "$HOME/launches"\n',
    { mode: 0o755 },
  );
  config({ editor: "code", editorWindow: "existing", openInEditor: false });
  run(["open", "other"]);
  expect(read(log)).toBe("code --reuse-window " + path + "\n");
  run(["open", "other", "-e", "zed", "--new-window"]);
  expect(read(log)).toEndWith("--new " + path + "\n");
  config({ editor: "auto", fallbackEditor: "code" });
  run(["open", "other"]);
  expect(read(log)).toEndWith("code " + path + "\n");
  env.TERM_PROGRAM = "zed";
  expect(run(["open", "other", "-v"]).stderr).toContain("Terminal host");
  expect(read(log)).toEndWith("\n" + path + "\n");
});

test("a fresh PR lookup can verify an existing legacy review without changing the branch", () => {
  remote();
  const head = publish();
  run(["add", url, "--no-open"]);
  run(["open", url], 1);
  env.META = JSON.stringify({
    headRefOid: head,
    isCrossRepository: false,
    headRepositoryOwner: { login: "acme" },
    headRepository: { name: "shop" },
  });
  run(["add", url, "--no-open"]);
  expect(git("rev-parse", "pr/456")).toBe(head);
  run(["open", url]);
  const next = publish();
  env.META = JSON.stringify({ headRefOid: next, isCrossRepository: true });
  run(["add", url, "-u", "--no-open"]);
  expect(run(["open", url], 1).stderr).toContain("external repository");
});

test("opening a missing remote branch respects tracking, setup approval and cached refs", async () => {
  remote();
  const ref = "refs/heads/fix/ACME-321-cached";
  publish(ref);
  config({
    fetchBeforeCreate: false,
    ticketPrefix: "ACME",
    postCreateCommands: ["touch configured"],
  });
  rmSync(join(home, "ssh"));
  await terminal(
    ["open", "321"],
    [
      ["Create and open", enter],
      ["Run these commands in the new worktree?", down.repeat(2) + enter],
    ],
  );
  const path = pathOf("321");
  expect(read(log)).toBe(path + "\n");
  expect(existsSync(join(path, "configured"))).toBeTrue();
  expect(git("-C", path, "rev-parse", "--symbolic-full-name", "@{upstream}")).toBe(
    "refs/remotes/origin/fix/ACME-321-cached",
  );
});

test("Create and open keeps the confirmed remote branch when a differently named local tracks it", async () => {
  remote();
  const upstream = publish("refs/heads/feature/search");
  git("switch", "-qc", "my-local", "--track", "origin/feature/search");
  git("commit", "-qm", "unpublished", "--allow-empty");
  const local = git("rev-parse", "HEAD");
  git("switch", "-q", "main");
  config({ fetchBeforeCreate: false });
  const output = await terminal(["open", "feature/search"], [["Create and open", enter]]);
  expect(output).toContain("Branch  feature/search");
  const path = join(trees, "feature/search");
  expect(read(log)).toBe(path + "\n");
  expect(git("-C", path, "branch", "--show-current")).toBe("feature/search");
  expect(git("-C", path, "rev-parse", "HEAD")).toBe(upstream);
  expect(git("-C", path, "rev-parse", "--symbolic-full-name", "@{upstream}")).toBe(
    "refs/remotes/origin/feature/search",
  );
  expect(git("rev-parse", "my-local")).toBe(local);
  expect(existsSync(join(trees, "my-local"))).toBeFalse();
});

test("previous access never relies on commit dates and a lone main checkout remains selectable", async () => {
  const output = await terminal(["open"], [["Enter to open", enter]]);
  expect(output).toContain("Main · Current");
  link("other");
  expect(run(["open", "-", "--print-path"], 1).stderr).toContain("No previous worktree");
  await terminal(
    ["open", "-"],
    [
      ["Select a worktree", enter],
      ["Enter to open", enter],
    ],
  );
  expect(pathOf("-")).toBe(join(home, "other"));
});

test("the picker shows dirty, locked and missing registrations and skips disabled rows", async () => {
  const path = link("work");
  git("worktree", "lock", path);
  writeFileSync(join(path, "untracked"), "mine");
  const missing = link("gone");
  renameSync(missing, missing + "-moved");
  const output = await terminal(["open"], [["Enter to open", "\x1b[A" + enter]]);
  expect(output).toContain("Changes · Locked");
  expect(output).toContain("Missing");
  expect(read(log)).toBe(repo + "\n");
  expect(read(join(path, "untracked"))).toBe("mine");
});

test("setup cannot silently change the approved checkout before the delegated launch", async () => {
  config({ postCreateCommands: ["git commit -qm changed --allow-empty"] });
  git("branch", "available");
  const output = await terminal(
    ["open", "available"],
    [
      ["Create and open", enter],
      ["Run these commands in the new worktree?", down.repeat(2) + enter],
    ],
    3,
  );
  expect(output).toContain("changed after selection");
  expect(existsSync(log)).toBeFalse();
  expect(pathOf("available")).toBe(join(trees, "available"));
});

test("a detached review during rebase retains its source warning", () => {
  remote();
  publish();
  run(["add", url, "--no-open"]);
  const path = join(trees, "pr/456");
  git("-C", path, "switch", "-q", "--detach");
  const admin = git("-C", path, "rev-parse", "--absolute-git-dir");
  mkdirSync(join(admin, "rebase-merge"));
  writeFileSync(join(admin, "rebase-merge/head-name"), "refs/heads/pr/456\n");
  expect(run(["open", "."], 1, path).stderr).toContain("Confirmation required");
  expect(pathOf(".", path)).toBe(path);
  expect(existsSync(log)).toBeFalse();
});

test("previews and picker status never execute Git filters before opening", async () => {
  writeFileSync(join(repo, "tracked"), "initial");
  git("add", "tracked");
  git("commit", "-qm", "tracked");
  git("config", "filter.preview.process", 'touch "$HOME/ran-filter"; exit 1');
  git("config", "filter.preview.required", "true");
  writeFileSync(join(repo, ".gitattributes"), "tracked filter=preview\n");
  writeFileSync(join(repo, "tracked"), "revised");
  run(["open", "-nv", "."]);
  await terminal(["open", "-n"], [["Enter to preview", enter]]);
  expect(existsSync(join(home, "ran-filter"))).toBeFalse();
  expect(existsSync(log)).toBeFalse();
});

test("Escape reviews hidden selections without opening anything", async () => {
  link("alpha");
  link("beta");
  const text = await terminal(
    ["open", "-m"],
    [
      ["0 selected", " "],
      ["1 selected", "zzzzzzzz"],
      ["hidden by search", enter],
      ["Include worktrees hidden", "\x1b"],
      ["1 selected", "\x03"],
    ],
    130,
  );
  expect(text).toContain("Hidden worktrees");
  expect(existsSync(log)).toBeFalse();
});

test("opening during a slow history write preserves both visits", () => {
  link("first");
  link("second");
  run(["open", "first"]);
  const file = join(history, readdirSync(history)[0]!);
  env.TEST_HISTORY_LOCK = file + ".lock";
  // Hold a competing writer's lock from the moment the editor launches.
  writeFileSync(
    env.EDITOR!,
    [
      "#!/bin/sh",
      'mkdir "$TEST_HISTORY_LOCK" || exit 1',
      '(sleep 0.8; rmdir "$TEST_HISTORY_LOCK") </dev/null >/dev/null 2>&1 &',
      "exit 0",
    ].join("\n"),
  );
  expect(run(["open", "second"]).stderr).not.toContain("history");
  expect(JSON.parse(read(file))).toHaveLength(2);
});

test("quoted editor commands preserve apostrophes in executable paths and flags", () => {
  const launcher = join(repo, "test editor");
  renameSync(env.EDITOR!, launcher);
  env.VISUAL = `"${launcher}" --name "user's editor"`;
  run(["open", "--main"]);
  expect(read(log)).toContain("--name user's editor " + repo);
});
