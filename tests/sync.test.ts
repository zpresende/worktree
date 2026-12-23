import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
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
function config(values: object) {
  writeFileSync(join(repo, ".worktree.json"), JSON.stringify(values));
}
function run(args: string[], expected = 0, cwd = repo, command = "sync") {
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
  picker = "Which worktrees would you like to sync?";
async function terminal(args: string[], steps: [string, string, (() => void)?][], expected = 0) {
  let output = "",
    offset = 0,
    step = 0;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([cli, "sync", ...args], {
    cwd: repo,
    env,
    terminal: {
      cols: 94,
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
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-sync-")));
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

function commit(path: string, file = "incoming", value = "main") {
  writeFileSync(join(path, file), value);
  git("-C", path, "add", "-f", "--", file);
  git("-C", path, "commit", "-qm", "update " + file);
  return git("-C", path, "rev-parse", "HEAD");
}
function head(path = repo) {
  return git("-C", path, "rev-parse", "HEAD");
}
function remote() {
  const url = join(home, "remote");
  git("clone", "-q", repo, url);
  git("remote", "add", "origin", url);
  git("fetch", "-q", "origin");
  return url;
}
test("sync options reject conflicting or unsafe requests before accessing Git", () => {
  expect(run(["--help"], 0, home).stdout).toContain("--no-install");
  for (const args of [
    ["-ai"],
    ["-a", "topic"],
    ["-i", "topic"],
    ["-rm"],
    ["-m", "--ff-only"],
    ["-r", "--ff-only"],
    ["--allow-published-rebase"],
    ["--install", "--no-install"],
    ["--no-resolve-lockfiles", "--resolve-lockfiles"],
    ["-y"],
    ["--force"],
  ])
    run(args, 2, home);
  expect(run([], 1).stderr).toContain("Could not determine");
  config({ syncStrategy: "invalid" });
  expect(run([], 2).stderr).toContain("syncStrategy");
});
test("current checkout from a subdirectory, personal config and selection by expanded ticket", () => {
  const a = add("feature/ACME-123-shop"),
    b = add("fix/ACME-1234");
  config({ baseBranch: "main", ticketPrefix: "ACME" });
  const before = head();
  const tip = commit(repo);
  expect(run(["123", "ACME-123"], 0).stdout).toContain("Fast-forward");
  expect(head(a)).toBe(tip);
  expect(head(b)).toBe(before);
  mkdirSync(join(a, "sub"));
  expect(run([], 0, join(a, "sub")).stdout).toContain("Already up to date");
  expect(head()).toBe(tip);
  expect(git("branch", "--show-current")).toBe("main");
});
test("ambiguous and missing requests stop before any checkout changes", () => {
  const a = add("ACME-12"),
    b = add("fix/ACME-12-shop");
  const before = head();
  config({ baseBranch: "main", ticketPrefix: "ACME" });
  commit(repo);
  expect(run(["12"], 1).stderr).toContain("refs/heads/ACME-12");
  run(["refs/heads/ACME-12", "unknown"], 1);
  expect(head(a)).toBe(before);
  run(["refs/heads/ACME-12"]);
  expect(head(a)).toBe(head());
  expect(head(b)).toBe(before);
});
test("bulk is scoped to this repository, fetches once and preserves the main checkout", () => {
  const url = remote(),
    original = head();
  const a = add("a"),
    b = add("b", join(home, "other folder"));
  const other = join(home, "independent");
  git("clone", "-q", url, other);
  const linked = join(home, "unrelated");
  git("-C", other, "worktree", "add", "-b", "other", linked);
  const tip = commit(url);
  const preview = run(["-anv"]);
  expect(preview.stdout).toContain(b);
  expect(git("rev-parse", "origin/main")).toBe(original);
  expect(head(b)).toBe(original);
  const result = run(["--all"], 0, a);
  expect(result.stdout.match(/Fetched origin/g)).toHaveLength(1);
  expect(head(a)).toBe(tip);
  expect(head(b)).toBe(tip);
  expect(head()).toBe(original);
  expect(head(linked)).toBe(original);
  expect(git("-C", url, "branch", "--list")).toBe("* main");
});
test("fetch failures block remote plans, cached and local bases stay usable", () => {
  const url = remote(),
    a = add("a");
  const tip = commit(url);
  git("fetch", "origin");
  rmSync(url, { recursive: true });
  expect(run(["a"], 1).stderr).toContain("--no-fetch");
  expect(head(a)).toBe(head());
  expect(run(["a", "--no-fetch"]).stderr).toContain("cached");
  expect(head(a)).toBe(tip);
  run(["-b", "a"]);
  expect(head()).toBe(tip);
});
test("per-target settings, a pinned local base and an explicit override", () => {
  const a = add("a"),
    b = add("b");
  const before = head();
  config({ baseBranch: "main" });
  writeFileSync(join(b, ".worktree.json"), JSON.stringify({ baseBranch: "a" }));
  const tip = commit(repo);
  run(["a", "b"]);
  expect(head(a)).toBe(tip);
  expect(head(b)).toBe(before);
  run(["-ab", "main"]);
  expect(head(b)).toBe(tip);
});
test("protect the remote base counterpart and preserve divergent history", () => {
  const url = remote();
  const tip = commit(url);
  config({ syncStrategy: "rebase" });
  run(["--rebase"], 1);
  expect(head()).not.toBe(tip);
  run([]);
  expect(head()).toBe(tip);
  const local = commit(repo, "local");
  run([]);
  expect(head()).toBe(local);
  commit(url, "other");
  expect(run([], 1).stderr).toContain("diverged");
  expect(head()).toBe(local);
});
test("merge and rebase divergent branches, reject ff-only and override unsafe Git defaults", () => {
  const a = add("a"),
    b = add("b");
  const local = commit(a, "local");
  const old = commit(b, "other");
  git("branch", "copy", old);
  git("config", "rebase.updateRefs", "true");
  git("config", "merge.ff", "only");
  const base = commit(repo);
  run(["--ff-only", "-b", "main", "a"], 1);
  expect(head(a)).toBe(local);
  run(["a", "-mb", "main"]);
  expect(git("-C", a, "rev-parse", "HEAD^2")).toBe(base);
  run(["b", "-rb", "main"]);
  expect(git("-C", b, "rev-parse", "HEAD^")).toBe(base);
  expect(git("rev-parse", "copy")).toBe(old);
});
test("published rebase requires narrow approval and never pushes", () => {
  const url = remote();
  const a = add("a");
  const published = commit(a, "topic");
  git("-C", a, "push", "-q", "-u", "origin", "a");
  commit(url);
  expect(run(["-r", "a"], 1).stderr).toContain("--allow-published-rebase");
  expect(head(a)).toBe(published);
  run(["a", "-r", "--allow-published-rebase"]);
  expect(head(a)).not.toBe(published);
  expect(git("-C", url, "rev-parse", "a")).toBe(published);
});
test("unsafe targets are blocked independently, ignored files survive collisions", () => {
  const dirty = add("dirty"),
    locked = add("locked"),
    ignored = add("ignored"),
    clean = add("clean");
  const before = head();
  git("worktree", "lock", locked);
  writeFileSync(join(dirty, "tracked"), "uncommitted");
  writeFileSync(join(ignored, ".env.local"), "personal");
  writeFileSync(join(clean, "untracked"), "ok");
  const tip = commit(repo, ".env.local", "team");
  const res = run(["-ab", "main"], 3);
  expect(res.stderr).toContain("Locked");
  expect(res.stderr).toContain("Uncommitted");
  expect(res.stderr).toContain("overwritten");
  expect(head(dirty)).toBe(before);
  expect(head(ignored)).toBe(before);
  expect(head(clean)).toBe(tip);
  expect(readFileSync(join(ignored, ".env.local"), "utf8")).toBe("personal");
});
test("conflicts pause with recovery guidance while independent checkouts continue", () => {
  const a = add("a"),
    b = add("b");
  commit(a, "tracked", "topic");
  const tip = commit(repo, "tracked", "updated");
  const output = run(["a", "b", "-b", "main"], 3);
  expect(output.stdout).toContain("git merge --continue");
  expect(output.stdout).toContain("git merge --abort");
  expect(output.stderr).toContain("tracked");
  expect(head(b)).toBe(tip);
  expect(git("-C", a, "ls-files", "-u")).toContain("tracked");
  expect(run(["a", "-b", "main"], 1).stderr).toContain("already in progress");
});
test("interactive picker preselects the current checkout, cancellation never updates branches", async () => {
  const a = add("a");
  const tip = commit(a);
  const before = head();
  await terminal(["-ib", "a"], [[picker, "\x03"]], 130);
  expect(head()).toBe(before);
  await terminal(["-ib", "a"], [[picker, enter]]);
  expect(head()).toBe(tip);
});

test("sync settings have defaults, scope and source and never expose commands", () => {
  const output = run([], 0, repo, "config").stdout;
  expect(output).toMatch(/syncStrategy +merge +Default/);
  expect(output).toMatch(/autoResolveLockfiles +true +Default/);
  expect(output).toMatch(/postSyncCommands +0 commands +Default/);
  config({
    syncStrategy: "ff-only",
    autoResolveLockfiles: false,
    postSyncCommands: ["secret command"],
  });
  const project = run([], 0, repo, "config").stdout;
  expect(project).toMatch(/syncStrategy +ff-only +Project/);
  expect(project).not.toContain("secret command");
  expect(run(["--global"], 0, repo, "config").stdout).not.toContain("postSyncCommands");
});

const approval = "Allow these commands to run after syncing?";
test("post-sync approval applies only to identical lists and updated worktrees", async () => {
  const a = add("a"),
    b = add("b");
  config({
    baseBranch: "main",
    postCreateCommands: ["touch wrong"],
    postSyncCommands: ["export VALUE=yes", "echo $VALUE >> ran"],
  });
  commit(repo);
  expect(run(["-an"]).stdout).toContain("Command approval required");
  expect(existsSync(join(a, "ran"))).toBeFalse();
  await terminal(["-a"], [[approval, "\x1b[A" + enter]]);
  for (const path of [a, b]) {
    expect(readFileSync(join(path, "ran"), "utf8")).toBe("yes\n");
    expect(existsSync(join(path, "wrong"))).toBeFalse();
  }
  run(["a"]);
  expect(readFileSync(join(a, "ran"), "utf8")).toBe("yes\n");
  commit(repo, "second");
  run(["a"]);
  expect(readFileSync(join(a, "ran"), "utf8")).toBe("yes\nyes\n");
  config({ baseBranch: "main", postSyncCommands: ["touch unexpected"] });
  expect(run(["b"], 3).stderr).toContain("approval");
  expect(head(b)).toBe(head());
  expect(existsSync(join(b, "unexpected"))).toBeFalse();
});
test("new shared commands from the incoming commit are never silently executed", () => {
  const a = add("a");
  const tip = commit(
    repo,
    ".worktree.json",
    JSON.stringify({ postSyncCommands: ["touch unexpected"] }),
  );
  run(["a", "-b", "main"], 3);
  expect(head(a)).toBe(tip);
  expect(existsSync(join(a, "unexpected"))).toBeFalse();
});
test("sync retry preserves shell state and does not repeat completed commands", async () => {
  const a = add("a");
  config({
    baseBranch: "main",
    postSyncCommands: ["echo 1 >> log", "test -e retry || (touch retry && false)", "echo 2 >> log"],
  });
  commit(repo);
  await terminal(
    ["a"],
    [
      [approval, down.repeat(2) + enter],
      ["Retry failed command", down + enter],
    ],
  );
  expect(readFileSync(join(a, "log"), "utf8")).toBe("1\n2\n");
});

function tool(name: string, script: string) {
  const bin = join(home, "bin");
  mkdirSync(bin, { recursive: true });
  if (name === "bun") {
    env.TEST_BUN = process.execPath;
    script = 'if [ "$1" = "--no-env-file" ]; then exec "$TEST_BUN" "$@"; fi\n' + script;
  }
  writeFileSync(join(bin, name), "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
  env.PATH = bin + ":" + process.env.PATH;
}
test("workspace changes install once and use the selected Node environment before custom commands", async () => {
  tool("pnpm", 'echo "$VERSION $*" >> log');
  mkdirSync(join(home, ".nvm"));
  writeFileSync(join(home, ".nvm/nvm.sh"), 'nvm(){ export VERSION="$(cat .nvmrc)"; }');
  commit(
    repo,
    "package.json",
    JSON.stringify({ workspaces: ["packages/*"], packageManager: "pnpm@10.0.0" }),
  );
  commit(repo, "pnpm-lock.yaml", "v1");
  commit(repo, ".nvmrc", "22");
  const a = add("a"),
    b = add("b");
  mkdirSync(join(repo, "packages/app"), { recursive: true });
  commit(repo, "packages/app/package.json", "{}");
  commit(repo, "pnpm-lock.yaml", "v2");
  config({ baseBranch: "main", postSyncCommands: ['echo "$VERSION custom" >> log'] });
  await terminal(["a"], [[approval, down.repeat(2) + enter]]);
  expect(readFileSync(join(a, "log"), "utf8")).toBe("22 install --frozen-lockfile\n22 custom\n");
  run(["b", "--no-install", "--no-commands"]);
  expect(existsSync(join(b, "log"))).toBeFalse();
});

test("approved lockfile repair stages only the resolved file and continues a merge", async () => {
  tool("pnpm", 'test "$2" = "--lockfile-only" || exit 1\necho resolved > pnpm-lock.yaml');
  commit(repo, "package.json", '{"packageManager":"pnpm@10.0.0"}');
  commit(repo, "pnpm-lock.yaml", "initial");
  const a = add("a"),
    b = add("b");
  commit(a, "pnpm-lock.yaml", "topic");
  commit(b, "pnpm-lock.yaml", "topic");
  commit(repo, "pnpm-lock.yaml", "base");
  await terminal(
    ["-b", "main", "a", "--no-install"],
    [["Allow these commands to repair", down.repeat(2) + enter]],
  );
  expect(readFileSync(join(a, "pnpm-lock.yaml"), "utf8")).toBe("resolved\n");
  expect(git("-C", a, "status", "--porcelain")).toBe("");
  expect(run(["-b", "main", "b", "--no-resolve-lockfiles"], 3).stdout).toContain(
    "git merge --continue",
  );
  expect(git("-C", b, "ls-files", "-u")).toContain("pnpm-lock.yaml");
});
test("mixed conflicts leave both files unmerged and give rebase recovery commands", () => {
  tool("pnpm", "touch unexpected");
  commit(repo, "package.json", "{}");
  commit(repo, "pnpm-lock.yaml", "initial");
  const a = add("a");
  writeFileSync(join(a, "pnpm-lock.yaml"), "topic");
  git("-C", a, "add", ".");
  commit(a, "package.json", '{"name":"branch"}');
  commit(repo, "package.json", '{"name":"base"}');
  commit(repo, "pnpm-lock.yaml", "base");
  expect(run(["a", "-rb", "main"], 3).stdout).toContain("git rebase --continue");
  expect(git("-C", a, "ls-files", "-u")).toContain("pnpm-lock.yaml");
  expect(existsSync(join(a, "unexpected"))).toBeFalse();
});

test("rebase resolves each lockfile conflict from the last replayed state", async () => {
  tool("pnpm", "echo repaired >> pnpm-lock.yaml");
  commit(repo, "package.json", "{}");
  commit(repo, "pnpm-lock.yaml", "initial\n");
  const a = add("a");
  commit(a, "pnpm-lock.yaml", "one\n");
  commit(a, "pnpm-lock.yaml", "two\n");
  commit(repo, "pnpm-lock.yaml", "base\n");
  await terminal(
    ["-rb", "main", "a", "--no-install", "--no-open"],
    [["Allow these commands to repair", down.repeat(2) + enter]],
  );
  expect(readFileSync(join(a, "pnpm-lock.yaml"), "utf8")).toBe("base\nrepaired\nrepaired\n");
  expect(git("-C", a, "branch", "--show-current")).toBe("a");
});
test("failed lockfile repair restores the exact conflict and leaves unrelated edits unstaged", async () => {
  tool("pnpm", "echo damaged >> tracked\necho repaired >> pnpm-lock.yaml");
  commit(repo, "package.json", "{}");
  commit(repo, "pnpm-lock.yaml", "initial\n");
  const a = add("a");
  commit(a, "pnpm-lock.yaml", "one\n");
  commit(repo, "pnpm-lock.yaml", "base\n");
  const file = join(a, "pnpm-lock.yaml");
  let original = "";
  const result = await terminal(
    ["-b", "main", "a", "--no-open"],
    [
      [
        "Allow these commands to repair",
        down.repeat(2) + enter,
        () => {
          original = readFileSync(file, "utf8");
        },
      ],
    ],
    3,
  );
  expect(result).toContain("git merge --abort");
  expect(original).toContain("<<<<<<<");
  expect(readFileSync(file, "utf8")).toBe(original);
  expect(readFileSync(join(a, "tracked"), "utf8")).toContain("damaged");
  expect(git("-C", a, "ls-files", "-u")).toContain("pnpm-lock.yaml");
  expect(git("-C", a, "show", ":tracked")).toBe("initial");
});
test("a stopped Node setup restores the rebase conflict before manual recovery", async () => {
  tool("pnpm", "touch unexpected");
  mkdirSync(join(home, ".nvm"));
  writeFileSync(join(home, ".nvm/nvm.sh"), "nvm(){ return 1; }");
  commit(repo, ".nvmrc", "22");
  commit(repo, "package.json", "{}");
  commit(repo, "pnpm-lock.yaml", "initial\n");
  const a = add("a");
  commit(a, "pnpm-lock.yaml", "topic\n");
  commit(repo, "pnpm-lock.yaml", "base\n");
  const result = await terminal(
    ["a", "-rb", "main", "--no-open"],
    [
      ["Allow these commands to repair", down.repeat(2) + enter],
      ["Retry failed command", enter],
    ],
    3,
  );
  expect(result).toContain("git rebase --continue");
  const contents = readFileSync(join(a, "pnpm-lock.yaml"), "utf8");
  expect(contents).toContain("<<<<<<<");
  expect(contents).toContain("topic\n");
  expect(contents).toContain("base\n");
  expect(existsSync(join(a, "unexpected"))).toBeFalse();
  expect(git("-C", a, "ls-files", "-u").split("\n")).toHaveLength(3);
});

test("interrupting regeneration restores all pending conflicts and keeps the merge paused", async () => {
  // Interrupt the package manager once it has actually overwritten the first file.
  tool("pnpm", "echo partial > pnpm-lock.yaml\nkill -INT $$");
  for (const name of ["first", "second"]) {
    mkdirSync(join(repo, name));
    commit(repo, name + "/package.json", "{}");
    commit(repo, name + "/pnpm-lock.yaml", "initial\n");
  }
  const a = add("topic");
  for (const name of ["first", "second"]) {
    writeFileSync(join(repo, name, "pnpm-lock.yaml"), "base\n");
    writeFileSync(join(a, name, "pnpm-lock.yaml"), "topic\n");
  }
  git("commit", "-am", "base");
  git("-C", a, "commit", "-am", "topic");
  const result = await terminal(
    ["topic", "-b", "main", "--no-open"],
    [["Allow these commands to repair", down.repeat(2) + enter]],
    130,
  );
  expect(result).toContain("Sync interrupted.");
  for (const name of ["first", "second"]) {
    const contents = readFileSync(join(a, name, "pnpm-lock.yaml"), "utf8");
    expect(contents).toContain("<<<<<<<");
    expect(contents).toContain("topic\n");
    expect(contents).toContain("base\n");
  }
  expect(git("-C", a, "ls-files", "-u").split("\n")).toHaveLength(6);
  expect(git("-C", a, "rev-parse", "MERGE_HEAD")).toBe(head());
});

test("a rejected merge commit reports partial progress and recovery without file conflicts", () => {
  const a = add("topic");
  const before = commit(a, "local");
  const incoming = commit(repo);
  writeFileSync(
    join(repo, ".git/hooks/commit-msg"),
    "#!/bin/sh\necho 'Project rejected merge' >&2\nexit 1\n",
    { mode: 0o755 },
  );
  const { stdout, stderr } = run(["topic", "-b", "main"], 3);
  expect(stderr).toContain("Project rejected merge");
  expect(stdout).toContain("cd ");
  expect(stdout).toContain("git status");
  expect(stdout).toContain("git merge --continue");
  expect(stdout).toContain("git merge --abort");
  expect(stdout + stderr).not.toContain("Resolve the conflicts");
  expect(head(a)).toBe(before);
  expect(git("-C", a, "rev-parse", "MERGE_HEAD")).toBe(incoming);
  expect(git("-C", a, "ls-files", "-u")).toBe("");
  expect(git("-C", a, "diff", "--cached", "--name-only")).toBe("incoming");
});

test("a hook that stops a rebase before it starts has no pending operation", () => {
  const a = add("topic");
  const before = commit(a, "local");
  commit(repo);
  writeFileSync(join(repo, ".git/hooks/pre-rebase"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const { stdout } = run(["topic", "-rb", "main"], 1);
  expect(stdout).not.toContain("git rebase --continue");
  expect(stdout).not.toContain("git rebase --abort");
  expect(head(a)).toBe(before);
  expect(git("-C", a, "status", "--porcelain")).toBe("");
});
test("a removed remote branch cannot silently resolve to a stale tracking ref", () => {
  const url = remote();
  const a = add("a");
  git("-C", url, "switch", "-c", "release");
  commit(url);
  git("fetch", "origin");
  git("-C", url, "switch", "main");
  git("-C", url, "branch", "-D", "release");
  expect(run(["a", "-b", "origin/release"], 1).stderr).toContain("Could not verify");
  expect(head(a)).toBe(head());
});
test("publication approval cannot override a missing upstream commit", () => {
  const url = remote();
  const a = add("a");
  const original = commit(a, "topic");
  git("-C", a, "push", "-q", "-u", "origin", "a");
  commit(url);
  git("-C", url, "switch", "a");
  commit(url, "other");
  expect(run(["a", "-r", "--allow-published-rebase"], 1).stderr).toContain("upstream");
  expect(head(a)).toBe(original);
});
test("rechecking a target catches edits during approval and prevents automatic stashing", async () => {
  const url = remote(),
    a = add("a");
  const original = commit(a, "topic");
  git("-C", a, "push", "-q", "-u", "origin", "a");
  git("config", "rebase.autoStash", "true");
  commit(url);
  await terminal(
    ["a", "-r"],
    [
      [
        "Continue with rebase",
        down + enter,
        () => writeFileSync(join(a, "tracked"), "uncommitted"),
      ],
    ],
    1,
  );
  expect(head(a)).toBe(original);
  expect(readFileSync(join(a, "tracked"), "utf8")).toBe("uncommitted");
  expect(git("stash", "list")).toBe("");
});

test("independent package roots regenerate together after one approval", async () => {
  const managers = [
    ["npm", "package-lock.json"],
    ["bun", "bun.lock"],
    ["yarn", "yarn.lock"],
  ] as const;
  for (const [name, file] of managers) {
    tool(name, "echo '{\"merged\":true}' > " + file);
    mkdirSync(join(repo, name));
    commit(repo, name + "/package.json", JSON.stringify({ packageManager: name + "@1.2.3" }));
    commit(repo, name + "/" + file, "{}");
  }
  const a = add("a");
  for (const [name, file] of managers) {
    writeFileSync(join(repo, name, file), '{"base":true}');
    writeFileSync(join(a, name, file), '{"branch":true}');
  }
  git("commit", "-am", "base");
  git("-C", a, "commit", "-am", "branch");
  await terminal(
    ["a", "-b", "main", "--no-install", "--no-open"],
    [["Allow these commands to repair", down.repeat(2) + enter]],
  );
  for (const [name, file] of managers)
    expect(readFileSync(join(a, name, file), "utf8")).toContain("merged");
  expect(git("-C", a, "status", "--porcelain")).toBe("");
});
test("no automatic fallback to the main checkout, detached and missing registrations stay untouched", () => {
  const a = add("a"),
    b = add("b");
  git("-C", a, "switch", "--detach");
  rmSync(b, { recursive: true });
  const output = run(["-ab", "main"], 1);
  expect(output.stderr).toContain("Detached HEAD");
  expect(output.stderr).toContain("Missing");
  expect(git("worktree", "list", "--porcelain")).toContain(b);
});

test("conflict editor targets the affected directory and leaves the merge paused", async () => {
  tool("zed", 'printf "%s" "$1" > "$HOME/editor"');
  const a = add("a");
  config({ editor: "zed", baseBranch: "main" });
  commit(a, "tracked", "local");
  commit(repo, "tracked", "incoming");
  await terminal(["a"], [["Open the worktree in Zed", enter]], 3);
  expect(readFileSync(join(home, "editor"), "utf8")).toBe(a);
  expect(git("-C", a, "ls-files", "-u")).toContain("tracked");
});

test("explicit installation override respects each checkout's config and skips custom commands", async () => {
  tool("npm", 'echo "$*" > installed');
  const a = add("a");
  commit(repo, "package.json", '{"packageManager":"npm@10"}');
  commit(repo, "package-lock.json", "{}");
  config({
    baseBranch: "main",
    installDependenciesOnSync: false,
    postSyncCommands: ["touch wrong"],
  });
  expect(run(["-n", "a", "--no-commands"]).stdout).not.toContain("npm ci");
  await terminal(["a", "--install", "--no-commands"], [[approval, down.repeat(2) + enter]]);
  expect(readFileSync(join(a, "installed"), "utf8")).toBe("ci\n");
  expect(existsSync(join(a, "wrong"))).toBeFalse();
});

test("interrupting post-sync setup keeps the completed update and stops the batch", async () => {
  const a = add("a"),
    b = add("b");
  const before = head();
  config({ baseBranch: "main", postSyncCommands: ["echo running-now && sleep 20", "touch wrong"] });
  const tip = commit(repo);
  await terminal(
    ["a", "b", "-v"],
    [
      [approval, down.repeat(2) + enter],
      ["\nrunning-now", "\x03"],
    ],
    130,
  );
  expect(head(a)).toBe(tip);
  expect(head(b)).toBe(before);
  expect(existsSync(join(a, "wrong"))).toBeFalse();
});

test("switching branches during approval prevents execution and saving trust", async () => {
  const dir = add("topic");
  commit(repo);
  config({ baseBranch: "main", postSyncCommands: ["touch unapproved"] });
  const output = await terminal(
    ["topic"],
    [
      [
        approval,
        "\x1b[A" + enter,
        () => {
          git("-C", dir, "switch", "-qc", "other", "HEAD~1");
        },
      ],
    ],
    3,
  );
  expect(output).toContain("changed after selection");
  expect(git("-C", dir, "branch", "--show-current")).toBe("other");
  expect(existsSync(join(dir, "unapproved"))).toBeFalse();
  expect(existsSync(join(home, ".config/worktree/trust"))).toBeFalse();
});

test("changing post-sync settings during approval invalidates the displayed commands", async () => {
  const dir = add("topic");
  commit(repo);
  config({ baseBranch: "main", postSyncCommands: ["touch old"] });
  const output = await terminal(
    ["topic"],
    [[approval, down.repeat(2) + enter, () => config({ postSyncCommands: ["touch replacement"] })]],
    3,
  );
  expect(output).toContain("commands changed during review");
  expect(existsSync(join(dir, "old"))).toBeFalse();
  expect(existsSync(join(dir, "replacement"))).toBeFalse();
});

test("hidden current selection requires approval before any sync", async () => {
  env.NO_COLOR = "1";
  const dir = add("beta");
  const original = head();
  const latest = commit(dir);
  const args = ["-i", "-b", "beta"];
  const output = await terminal(
    args,
    [
      [picker, "beta"],
      ["hidden by search", enter],
      ["Include worktrees hidden", enter],
      [picker, "\x03"],
    ],
    130,
  );
  expect(output).toContain("Hidden: main");
  expect(head()).toBe(original);
  await terminal(args, [
    [picker, "beta"],
    ["hidden by search", enter],
    ["Include worktrees hidden", down + enter],
  ]);
  expect(head()).toBe(latest);
});

test("identical commands default to skip across worktrees and can be allowed for one sync", async () => {
  const a = add("a"),
    b = add("b");
  config({ baseBranch: "main", postSyncCommands: ["touch ran"] });
  commit(repo);
  const text = await terminal(["-a"], [[approval, enter]]);
  expect(text).toContain("every worktree in this sync");
  for (const path of [a, b]) expect(existsSync(join(path, "ran"))).toBeFalse();
  commit(repo, "again");
  await terminal(["-a"], [[approval, down.repeat(2) + enter]]);
  for (const path of [a, b]) expect(existsSync(join(path, "ran"))).toBeTrue();
  commit(repo, "third");
  expect(run(["a"], 3).stderr).toContain("approval");
});
