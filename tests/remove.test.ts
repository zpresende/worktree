import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

setDefaultTimeout(30000);
const cli = resolve(
  import.meta.dir,
  "..",
  process.env.TEST_COMPILED === "1" ? "dist/worktree" : "worktree",
);
let home: string, repo: string, root: string, env: Record<string, string>;
function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: repo, env });
  if (!result.success) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}
function add(branch: string, path = join(root, branch)) {
  git("worktree", "add", "-q", "-b", branch, path);
  return path;
}
function has(branch: string) {
  return !!git("branch", "--list", branch);
}
function config(values: object) {
  writeFileSync(join(repo, ".worktree.json"), JSON.stringify(values));
}
function run(args: string[], expected = 0, cwd = repo, command = "remove") {
  const proc = Bun.spawnSync([cli, command, ...args], {
    cwd,
    env,
    stdin: "ignore",
    timeout: 20000,
  });
  const stdout = proc.stdout.toString(),
    stderr = proc.stderr.toString();
  if (proc.exitCode !== expected)
    throw new Error(`Expected ${expected}, got ${proc.exitCode}: ${stdout} ${stderr}`);
  return { stdout, stderr };
}
const down = "\x1b[B",
  enter = "\r",
  picker = "Which worktrees would you like to remove?",
  confirm = "Remove this worktree and its local branch?";
async function terminal(
  args: string[],
  steps: [string, string, (() => void)?][],
  expected = 0,
  cols = 94,
) {
  let output = "",
    offset = 0,
    step = 0;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([cli, "rm", ...args], {
    cwd: repo,
    env,
    terminal: {
      cols,
      rows: 42,
      data(term, bytes) {
        output += decoder.decode(bytes, { stream: true });
        const next = steps[step];
        if (next && stripVTControlCharacters(output.slice(offset)).includes(next[0])) {
          offset = output.length;
          step++;
          next[2]?.();
          term.write(next[1]);
        }
      },
    },
  });
  const timer = setTimeout(() => proc.kill(), 18000);
  try {
    const code = await proc.exited;
    const text = stripVTControlCharacters(output);
    if (code !== expected || step !== steps.length)
      throw new Error(`Exit ${code}, step ${step}/${steps.length}: ${text.slice(-1800)}`);
    return text;
  } finally {
    clearTimeout(timer);
    proc.terminal?.close();
  }
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-remove-")));
  repo = join(home, "shop's repo");
  root = repo + "-worktrees";
  mkdirSync(repo);
  env = {
    HOME: home,
    PATH: process.env.PATH!,
    GIT_CONFIG_NOSYSTEM: "1",
    TERM: "xterm-256color",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  git("init", "-q", "-b", "main");
  writeFileSync(join(repo, ".gitignore"), "node_modules/\ndist/\n.env.local\n");
  writeFileSync(join(repo, "tracked"), "initial");
  git("add", ".");
  git("commit", "-qm", "initial");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("both command names expose grouped help and reject conflicting short or long flags", () => {
  for (const command of ["remove", "rm"]) {
    const help = run(["--help"], 0, home, command).stdout;
    for (const text of [
      "-a, --all",
      "-k, --keep-branch",
      "-f, --force",
      "-n, --dry-run",
      "-v, --verbose",
      "-y, --yes",
      "Examples:",
    ])
      expect(help).toContain(text);
  }
  for (const args of [
    [],
    ["--all", "one"],
    ["-afy"],
    ["--force", "-ay"],
    ["one", "one", "-fy"],
    ["-fy"],
    ["--merged", "-a"],
  ])
    run(args, 2, home);
  run(["example", "--yes"], 1, home);
  expect(run(["-ay"]).stdout).toContain("Nothing to remove");
});

test("ticket expansion, deduplication and exact names remove only reviewed branches", () => {
  const path = add("old/ACME-12-fix"),
    other = add("old/ACME-123-other");
  config({ ticketPrefix: "ACME", branchTypes: ["feature"] });
  const sub = join(repo, "nested");
  mkdirSync(sub);
  const review = run(["12", "acme-12", "old/ACME-12-fix", "-nv"], 0, sub, "rm");
  expect(review.stdout).toContain(path);
  expect(review.stdout).toContain("1 worktree and 1 local branch");
  expect(review.stdout).not.toContain("ACME-123-other");
  expect(existsSync(path)).toBeTrue();
  run(["12", "acme-12", "-y"], 0, sub);
  expect(existsSync(path)).toBeFalse();
  expect(has("old/ACME-12-fix")).toBeFalse();
  expect(existsSync(other)).toBeTrue();
  run(["old/ACME-123-other", "--yes", "-k"]);
  expect(has("old/ACME-123-other")).toBeTrue();
  expect(existsSync(dirname(other))).toBeFalse();
  expect(existsSync(root)).toBeTrue();
  expect(git("branch", "--show-current")).toBe("main");
});

test("bare ticket branches cannot shadow other matches, even with -fy", async () => {
  config({ ticketPrefix: "ACME" });
  const bare = add("ACME-123");
  const feature = add("feature/ACME-123-add-search");
  const other = add("fix/ACME-1234-other");
  for (const path of [bare, feature]) writeFileSync(join(path, "notes.txt"), "keep");
  for (const input of ["ACME-123", "acme-123", "123"]) {
    const { stderr } = run([input, "-y"], 1);
    expect(stderr).toContain("refs/heads/ACME-123");
    expect(stderr).toContain("refs/heads/feature/ACME-123-add-search");
    expect(stderr).not.toContain("ACME-1234");
    run([input, "-fy"], 2, repo, "rm");
  }
  const output = await terminal(["123"], [["Which worktrees should be removed", "\x03"]], 130);
  expect(output).toContain("feature/ACME-123-add-search");
  for (const path of [bare, feature])
    expect(readFileSync(join(path, "notes.txt"), "utf8")).toBe("keep");
  run(["refs/heads/ACME-123", "-fy"]);
  expect(existsSync(bare)).toBeFalse();
  expect(existsSync(feature)).toBeTrue();
  expect(existsSync(other)).toBeTrue();
});

test("ambiguous targets, missing prefixes, unknown labels and invalid configuration fail closed", () => {
  const first = add("fix/X-1-first");
  add("feature/X-1-second");
  const noTicket = add("chore/NONE-update");
  run(["1", "-y"], 2);
  run(["no-ticket", "-y"], 2);
  expect(run(["x-1", "-y"], 1).stderr).toContain("feature/X-1-second");
  run(["X-1", "-fy"], 2);
  run(["fix/X-1-first", "missing", "-y"], 1);
  config({ ticketPrefix: 42 });
  expect(run(["-ay"], 2).stderr).toContain("ticketPrefix");
  expect(existsSync(first)).toBeTrue();
  config({ noTicketLabel: "NONE" });
  run(["no-jira", "no-ticket", "-y"]);
  expect(existsSync(noTicket)).toBeFalse();
});

test("a dry run lists file risks without modifying the index, refs or worktrees", () => {
  const path = add("fix/dirty");
  writeFileSync(join(path, "staged"), "a");
  git("-C", path, "add", "staged");
  writeFileSync(join(path, "tracked"), "changes");
  writeFileSync(join(path, "file"), "file");
  writeFileSync(join(path, ".env.local"), "SECRET_VALUE");
  git("config", "status.showUntrackedFiles", "no");
  const index = join(git("-C", path, "rev-parse", "--absolute-git-dir"), "index");
  const before = readFileSync(index),
    refs = git("show-ref");
  const { stdout } = run(["fix/dirty", "-nf"]);
  for (const item of ["Staged", "Modified", "Untracked", ".env.local"])
    expect(stdout).toContain(item);
  expect(stdout).not.toContain("SECRET_VALUE");
  expect(readFileSync(index)).toEqual(before);
  expect(git("show-ref")).toBe(refs);
  run(["fix/dirty", "-fy"], 1);
  expect(existsSync(path)).toBeTrue();
});

test("forced removal requires a single explicit target and never drops unpublished commits", () => {
  const dirty = add("fix/dirty"),
    clean = add("fix/clean");
  writeFileSync(join(dirty, "untracked"), "contents");
  run(["fix/dirty", "-f"], 1);
  run(["fix/clean", "fix/dirty", "-y"], 1);
  expect(existsSync(clean)).toBeTrue();
  git("-C", dirty, "commit", "-qm", "unpublished", "--allow-empty");
  expect(run(["fix/dirty", "-fy"], 1).stderr).toContain("Unpublished commits");
  run(["fix/dirty", "-fky"]);
  expect(existsSync(dirty)).toBeFalse();
  expect(git("log", "-1", "--format=%s", "fix/dirty")).toBe("unpublished");
});

test("bulk removal respects custom scope and skips unsafe worktrees, preserving unrelated files", () => {
  root = join(home, "custom", "shop's repo");
  config({ worktreeDirectory: "../custom/{repo}" });
  const clean = add("feature/clean"),
    dirty = add("feature/dirty"),
    secret = add("feature/secret"),
    local = add("fix/local");
  const outside = add("fix/external", join(root + "-other", "other", "fix"));
  git("-C", local, "commit", "--allow-empty", "-qm", "private");
  mkdirSync(join(clean, "node_modules"));
  writeFileSync(join(clean, "node_modules/file"), "generated");
  writeFileSync(join(dirty, "file"), "untracked");
  writeFileSync(join(secret, ".env.local"), "secret");
  const { stdout, stderr } = run(["-ay"]);
  expect(stdout).toContain("node_modules/");
  expect(stderr).toContain("Unpublished commits");
  expect(stderr).toContain("Ignored files");
  expect(existsSync(clean)).toBeFalse();
  for (const path of [dirty, secret, outside, local]) expect(existsSync(path)).toBeTrue();
  run(["--all", "--keep-branch", "--yes"]);
  expect(existsSync(local)).toBeFalse();
  expect(has("fix/local")).toBeTrue();
  run(["fix/external", "-y"]);
  expect(existsSync(dirname(outside))).toBeTrue();
});

test("main, invoking checkout, locked and missing worktrees survive force and bulk", () => {
  const current = add("fix/current"),
    locked = add("fix/lock"),
    missing = add("fix/gone");
  const sub = join(current, "sub");
  mkdirSync(sub);
  git("worktree", "lock", "--reason", "waiting", locked);
  rmSync(missing, { recursive: true });
  expect(run(["main", "-fy"], 1, sub).stderr).toContain("main checkout");
  expect(run(["fix/current", "-fy"], 1, sub).stderr).toContain("cd ");
  expect(run(["fix/lock", "-fy"], 1).stderr).toContain("waiting");
  expect(run(["fix/gone", "-fy"], 1).stderr).toContain("prune --dry-run");
  run(["-ay"], 0, sub);
  expect(existsSync(current)).toBeTrue();
  expect(existsSync(locked)).toBeTrue();
  expect(git("worktree", "list", "--porcelain")).toContain(missing);
});

test("protect nested worktrees, operations in progress, submodules and replaced directories", () => {
  const parent = add("fix/parent");
  add("nested", join(parent, "inside"));
  expect(run(["fix/parent", "-fy"], 1).stderr).toContain("another checkout");
  const busy = add("fix/busy");
  const admin = git("-C", busy, "rev-parse", "--absolute-git-dir");
  writeFileSync(join(admin, "MERGE_HEAD"), git("rev-parse", "HEAD") + "\n");
  expect(run(["fix/busy", "-fy"], 1).stderr).toContain("operation in progress");
  const sub = add("fix/submodule");
  git(
    "-C",
    sub,
    "update-index",
    "--add",
    "--cacheinfo",
    "160000," + git("rev-parse", "HEAD") + ",lib",
  );
  expect(run(["fix/submodule", "-fy"], 1).stderr).toContain("submodules");
  const link = add("fix/link");
  rmSync(link, { recursive: true });
  symlinkSync(repo, link);
  run(["fix/link", "-fy"], 1);
  expect(existsSync(join(repo, "tracked"))).toBeTrue();
});

test("remote reachability, retained bases and a moved remote tip govern branch deletion", () => {
  const path = add("feature/published");
  git("-C", path, "commit", "--allow-empty", "-qm", "work");
  const sha = git("-C", path, "rev-parse", "HEAD");
  git("update-ref", "refs/remotes/upstream/feature/published", "HEAD");
  run(["feature/published", "-y"], 1);
  git("update-ref", "refs/remotes/upstream/feature/published", sha);
  run(["feature/published", "-y"]);
  expect(git("rev-parse", "refs/remotes/upstream/feature/published")).toBe(sha);
  expect(has("feature/published")).toBeFalse();
  add("release");
  config({ baseBranch: "release" });
  run(["release", "-y"]);
  expect(has("release")).toBeTrue();
});

test("a recreated branch does not inherit tracking from a deleted branch", () => {
  const branch = "feature/ACME-123-add-search";
  add(branch);
  git("branch", "--set-upstream-to=main", branch);
  git("config", "--local", "branch." + branch + ".pushRemote", "origin");
  const key = "branch." + branch + ".other.remote";
  git("config", "--local", key, "unrelated");
  run([branch, "-n"]);
  expect(git("config", "--local", "branch." + branch + ".remote")).toBe(".");
  run([branch, "-y"]);
  expect(git("config", "--local", key)).toBe("unrelated");
  expect(git("config", "--local", "--name-only", "--list")).not.toContain(
    "branch." + branch + ".pushremote",
  );
  run(["feature", "ACME-123", "Add search", "--no-open"], 0, repo, "new");
  expect(git("for-each-ref", "--format=%(upstream)", "refs/heads/" + branch)).toBe("");
  expect(git("config", "--local", "--name-only", "--list")).not.toContain(
    "branch." + branch + ".merge",
  );
});

test("cleanup only removes the deleted branch's own local settings", () => {
  const branch = "fix/Release.2+patch";
  add(branch);
  add("fix/retained");
  git("branch", "--set-upstream-to=main", "fix/retained");
  const key = "branch." + branch + ".remote";
  git("config", "--local", key, "origin");
  git("config", "--local", key.toLowerCase(), "other");
  git("config", "--global", key, "global");
  run(["fix/retained", "-ky"]);
  expect(git("config", "--local", "branch.fix/retained.merge")).toBe("refs/heads/main");
  run([branch, "-y"]);
  expect(git("config", "--get-all", key)).toBe("global");
  expect(git("config", "--local", key.toLowerCase())).toBe("other");
});

test("a branch deletion failure leaves the directory removed and the ref intact", () => {
  const path = add("fix/partial");
  git("branch", "--set-upstream-to=main", "fix/partial");
  const lock = join(repo, ".git/refs/heads/fix/partial.lock");
  writeFileSync(lock, "");
  const result = run(["fix/partial", "-y"], 3);
  expect(result.stderr).toContain("Worktree removed, but local branch deletion failed");
  expect(existsSync(path)).toBeFalse();
  expect(has("fix/partial")).toBeTrue();
  expect(git("config", "--local", "branch.fix/partial.merge")).toBe("refs/heads/main");
});

test("a locked local config reports incomplete cleanup after successful ref deletion", () => {
  const path = add("fix/settings");
  git("branch", "--set-upstream-to=main", "fix/settings");
  const lock = join(repo, ".git/config.lock");
  writeFileSync(lock, "another process");
  const result = run(["fix/settings", "-y"], 3);
  expect(result.stderr).toContain("The local branch was deleted");
  expect(result.stderr).not.toContain("local branch deletion failed");
  expect(has("fix/settings")).toBeFalse();
  expect(existsSync(path)).toBeFalse();
  expect(readFileSync(lock, "utf8")).toBe("another process");
});

test("searchable multiselect preserves choices while filtering and supports cancellation", async () => {
  const a = add("fix/apples"),
    b = add("fix/berries");
  await terminal([], [[picker, "\x03"]], 130);
  const text = await terminal(
    [],
    [
      [picker, "apples "],
      ["1 selected", "\x15berries "],
      ["2 selected", enter],
      ["Remove 2 worktrees", down + enter],
    ],
  );
  expect(text).toContain("Removal complete");
  expect(existsSync(a) || existsSync(b)).toBeFalse();
});

test("cancel is the default, and file changes during review stop removal", async () => {
  const path = add("fix/recheck");
  await terminal([], [[confirm, enter]], 1);
  expect(existsSync(path)).toBeTrue();
  const text = await terminal(
    ["fix/recheck"],
    [[confirm, down + enter, () => writeFileSync(join(path, "new"), "changes")]],
    1,
  );
  expect(text).toContain("changed after review");
  expect(existsSync(path)).toBeTrue();
  await terminal(["fix/recheck"], [["permanently discarded", down + enter]]);
  expect(existsSync(path)).toBeFalse();
});

test("interactive ticket disambiguation and unpublished branch retention", async () => {
  const a = add("fix/X-1-a"),
    b = add("fix/X-1-b");
  git("-C", a, "commit", "-qm", "local", "--allow-empty");
  await terminal(
    ["X-1"],
    [
      ["Which worktrees should be removed", " " + enter],
      ["How would you like to proceed?", down + enter],
    ],
  );
  expect(existsSync(a)).toBeFalse();
  expect(existsSync(b)).toBeTrue();
  expect(has("fix/X-1-a")).toBeTrue();
});

test("detached worktrees require a retained reference and are outside default bulk removal", async () => {
  const path = join(root, "detached");
  git("worktree", "add", "--detach", "-q", path);
  run(["--all", "--yes"]);
  expect(existsSync(path)).toBeTrue();
  git("-C", path, "commit", "--allow-empty", "-qm", "unreferenced");
  const blocked = await terminal([], []);
  expect(blocked).toContain("unreferenced commits");
  expect(existsSync(path)).toBeTrue();
  git("-C", path, "branch", "preserved");
  await terminal([], [["Remove this detached worktree?", down + enter]]);
  expect(has("preserved")).toBeTrue();
  expect(existsSync(path)).toBeFalse();
});

test("bulk review allows editing, preserves protected remote base counterparts and reports skips", async () => {
  git("update-ref", "refs/remotes/origin/release", "HEAD");
  config({ baseBranch: "origin/release" });
  const release = add("release"),
    other = add("topic");
  const text = await terminal(
    ["--all"],
    [
      ["Remove 2 worktrees", down.repeat(2) + enter],
      [picker, " " + enter],
      ["Remove 1 worktree", down + enter],
    ],
  );
  expect(text).toContain("Protected base branch");
  expect(text).toContain("Skipped");
  expect(existsSync(release)).toBeFalse();
  expect(has("release")).toBeTrue();
  expect(existsSync(other)).toBeTrue();
});

test("a changed branch and new locks invalidate review without stopping independent targets", async () => {
  const first = add("fix/a"),
    second = add("fix/b"),
    third = add("fix/c");
  const text = await terminal(
    ["fix/a", "fix/b", "fix/c"],
    [
      [
        "Remove 3 worktrees",
        down + enter,
        () => {
          git("-C", first, "switch", "-qc", "fix/moved");
          git("worktree", "lock", second);
        },
      ],
    ],
    3,
  );
  expect(text).toContain("changed after review");
  expect(text).toContain("Locked");
  expect(existsSync(first) && existsSync(second)).toBeTrue();
  expect(existsSync(third)).toBeFalse();
  expect(has("fix/a")).toBeTrue();
  expect(has("fix/moved")).toBeTrue();
});

test("bulk forced review defaults to cancel and ignored files require individual approval", async () => {
  const dirty = add("fix/dirty"),
    ignored = add("fix/secret");
  writeFileSync(join(dirty, "untracked"), "data");
  writeFileSync(join(ignored, ".env.local"), "secret");
  await terminal(["-af"], [["Discard changes and remove", enter]], 1);
  expect(existsSync(dirty)).toBeTrue();
  await terminal(["-af"], [["Discard changes and remove", down + enter]]);
  expect(existsSync(dirty)).toBeFalse();
  expect(existsSync(ignored)).toBeTrue();
  await terminal(["fix/secret"], [["permanently discarded", down + enter]]);
  expect(existsSync(ignored)).toBeFalse();
});

test("interrupting a batch stops subsequent removals and reports what remains", async () => {
  const first = add("fix/first"),
    second = add("fix/second");
  const text = await terminal(
    ["fix/first", "fix/second", "-y"],
    [["Removed fix/first", "\x03"]],
    130,
  );
  expect(text).toContain("Unattempted             1");
  expect(existsSync(first)).toBeFalse();
  expect(existsSync(second)).toBeTrue();
  expect(has("fix/second")).toBeTrue();
});

test("no-color picker shows focus at narrow widths and Escape returns to the selection", async () => {
  env.NO_COLOR = "1";
  const a = add("alpha"),
    b = add("beta");
  const text = await terminal(
    [],
    [
      ["› ◻ alpha", down],
      ["› ◻ beta", " " + enter],
      ["Remove this worktree", "\x1b"],
      ["1 selected", "\x03"],
    ],
    130,
    36,
  );
  expect(text).toContain("Removal interrupted.");
  expect(existsSync(a) && existsSync(b)).toBeTrue();
});
