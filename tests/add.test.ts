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
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

setDefaultTimeout(40000);
const cli = resolve(
  import.meta.dir,
  "..",
  process.env.TEST_COMPILED === "1" ? "dist/worktree" : "worktree",
);
let home: string, repo: string, trees: string, env: Record<string, string>;
const read = (path: string) => readFileSync(path, "utf8");
const config = (settings: object) =>
  writeFileSync(join(repo, ".worktree.json"), JSON.stringify(settings));
function git(...args: string[]) {
  const result = Bun.spawnSync(["git", ...args], { cwd: repo, env });
  if (!result.success) throw new Error(result.stderr.toString());
  return result.stdout.toString().trim();
}
function run(args: string[], status = 0, cwd = repo) {
  const proc = Bun.spawnSync([cli, ...args], { cwd, env, stdin: "ignore", timeout: 12000 });
  const stdout = proc.stdout.toString(),
    stderr = proc.stderr.toString();
  if (proc.exitCode !== status)
    throw new Error(`Expected ${status}, got ${proc.exitCode}: ${stdout} ${stderr}`);
  return { stdout, stderr };
}
const enter = "\r",
  down = "\x1b[B",
  trust = "Run these commands in the new worktree?";
type Step = [string, string];
async function terminal(args: string[], steps: Step[], status = 0) {
  let output = "",
    offset = 0,
    step = 0;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([cli, ...args], {
    cwd: repo,
    env,
    terminal: {
      cols: 90,
      rows: 42,
      data(term, bytes) {
        output += decoder.decode(bytes, { stream: true });
        const next = steps[step];
        if (next && stripVTControlCharacters(output.slice(offset)).includes(next[0])) {
          offset = output.length;
          step++;
          term.write(next[1]);
        }
      },
    },
  });
  const timer = setTimeout(() => proc.kill(), 12000);
  try {
    const code = await proc.exited;
    const text = stripVTControlCharacters(output);
    if (code !== status || step !== steps.length)
      throw new Error(`Exit ${code}, step ${step}/${steps.length}: ${text.slice(-1700)}`);
    return text;
  } finally {
    clearTimeout(timer);
    proc.terminal?.close();
  }
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-add-")));
  repo = join(home, "shop's repo");
  trees = repo + "-worktrees";
  mkdirSync(repo);
  env = {
    HOME: home,
    PATH: home + ":" + process.env.PATH!,
    GIT_ALLOW_PROTOCOL: "file",
    EDITOR: join(home, "editor"),
    GIT_CONFIG_NOSYSTEM: "1",
    TERM: "xterm-256color",
    GIT_AUTHOR_NAME: "Test",
    GIT_AUTHOR_EMAIL: "test@example.com",
    GIT_COMMITTER_NAME: "Test",
    GIT_COMMITTER_EMAIL: "test@example.com",
  };
  writeFileSync(
    env.EDITOR!,
    '#!/bin/sh\nprintf "%s" "$1" > "$HOME/opened"\necho child-output\nexit "${EXIT_EDITOR:-0}"\n',
    { mode: 0o755 },
  );
  writeFileSync(join(home, "gh"), '#!/bin/sh\necho called >> "$HOME/gh.log"\nprintf %s "$META"\n', {
    mode: 0o755,
  });
  git("init", "-q", "-b", "main");
  git("commit", "--allow-empty", "-qm", "initial");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const url = "https://github.com/acme/shop/pull/456";
function remote() {
  const upstream = join(home, "upstream");
  git("init", "-q", "--bare", upstream);
  git("remote", "add", "origin", "git@github.com:acme/shop.git");
  // Keep the GitHub fetch URL intact. Only the test transport talks to a local repository.
  env.GIT_ALLOW_PROTOCOL = "file:ssh";
  env.GIT_SSH_VARIANT = "simple";
  env.GIT_SSH = join(home, "ssh");
  writeFileSync(
    env.GIT_SSH,
    `#!/bin/sh
[ "$1" = git@github.com ] || exit 1
case "$2" in
  "git-upload-pack 'acme/shop.git'") exec git-upload-pack "$HOME/upstream" ;;
  "git-receive-pack 'acme/shop.git'") exec git-receive-pack "$HOME/upstream" ;;
  *) exit 1 ;;
esac
`,
    { mode: 0o755 },
  );
}
function publish(ref = "refs/pull/456/head", name = "change") {
  git("commit", "-qm", name, "--allow-empty");
  git("push", "-q", "origin", "HEAD:" + ref);
  return git("rev-parse", "HEAD");
}

test("local branches, tickets, full refs, path-only and repeated invocations preserve the invoking checkout", () => {
  git("branch", "wip/ACME-123-search");
  git("branch", "ACME-123");
  config({ ticketPrefix: "ACME" });
  writeFileSync(join(repo, "dirty"), "mine");
  expect(run(["add", "123"], 1).stderr).toContain("refs/heads/ACME-123");
  expect(run(["add", "refs/heads/ACME-123", "-nv"]).stdout).toContain(trees);
  expect(existsSync(trees)).toBeFalse();
  expect(run(["add", "refs/heads/ACME-123", "--print-path"]).stdout).toBe(trees + "/ACME-123\n");
  expect(run(["add", "main", "--print-path", "--open"]).stdout).toBe(repo + "\n");
  expect(existsSync(join(home, "opened"))).toBeFalse();
  run(["add", "refs/heads/ACME-123", "--open"]);
  expect(read(join(home, "opened"))).toBe(trees + "/ACME-123");
  expect(read(join(repo, "dirty"))).toBe("mine");
  expect(git("branch", "--show-current")).toBe("main");
});

test("remote-only branch tracks the exact upstream and behind branches require permission", () => {
  remote();
  const ref = "refs/heads/fix/login";
  publish(ref);
  git("update-ref", "-d", "refs/remotes/origin/fix/login");
  run(["add", "origin/fix/login", "--no-open"]);
  expect(git("rev-parse", "--symbolic-full-name", "fix/login@{upstream}")).toBe(
    "refs/remotes/origin/fix/login",
  );
  run(["rm", "fix/login", "-ky"]);
  const latest = publish(ref);
  expect(run(["add", "fix/login"], 1).stderr).toContain("--update");
  run(["add", "fix/login", "--no-update", "--no-open"]);
  expect(git("rev-parse", "fix/login")).not.toBe(latest);
  run(["rm", "fix/login", "-ky"]);
  run(["add", "fix/login", "--no-fetch", "-u", "--no-open"]);
  expect(git("rev-parse", "fix/login")).toBe(latest);
});

test("PR preview is offline, checkout pins the head and removal cleans registration and metadata", () => {
  remote();
  const commit = publish();
  const refs = git("show-ref");
  expect(run(["add", url + "/files?view=1#test", "-nv"]).stdout).toContain("pending fetch");
  expect(git("show-ref")).toBe(refs);
  expect(existsSync(join(home, "gh.log"))).toBeFalse();
  run(["add", url.replace("acme", "other")], 1);
  run(["add", "-p", "456", "--no-fetch"], 1);
  run(["add", url]);
  expect(git("rev-parse", "pr/456")).toBe(commit);
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(commit);
  expect(git("for-each-ref", "--format=%(upstream)", "refs/heads/pr/456")).toBe("");
  expect(existsSync(join(home, "opened"))).toBeFalse();
  expect(run(["add", "--pr", "456", "--print-path", "--no-fetch"]).stdout).toBe(
    trees + "/pr/456\n",
  );
  expect(run(["remove", "--all", "-n"]).stdout).toContain("GitHub PR #456");
  run(["remove", url.replace("acme", "other"), "-y"], 1);
  run(["rm", "-p", "456", "-ky"]);
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(commit);
  run(["add", "--pr", "456", "--no-fetch"]);
  run(["remove", url + "/commits", "-y"]);
  expect(existsSync(join(trees, "pr"))).toBeFalse();
  expect(git("config", "--local", "--list")).not.toContain("worktreeprhead");
  expect(git("branch", "--list", "pr/456")).toBe("");
});

test("only additional unpublished commits require protection during PR cleanup", () => {
  remote();
  const head = publish(undefined, "contributor");
  git("checkout", "-q", "--detach", "HEAD~1");
  git("branch", "-f", "main", "HEAD");
  run(["add", "-p", "456"]);
  const dir = trees + "/pr/456";
  git("-C", dir, "commit", "--allow-empty", "-qm", "review notes");
  const preview = run(["remove", "-p", "456", "-n"]).stdout;
  expect(preview).toContain("review notes");
  expect(preview).not.toContain("contributor");
  expect(run(["remove", "-ay"]).stderr).toContain("Unpublished");
  run(["rm", "-p", "456", "-fy"], 1);
  run(["add", "-p", "456", "-u"], 1);
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(head);
  expect(existsSync(dir)).toBeTrue();
});

test("repeated PR updates require clean fast-forward, preserve recorded head and detect dependencies", () => {
  remote();
  const initial = publish();
  run(["add", "-p", "456"]);
  const dir = trees + "/pr/456";
  writeFileSync(join(repo, "package.json"), '{"packageManager":"pnpm@9"}');
  git("add", "package.json");
  const latest = publish();
  writeFileSync(join(dir, "dirty"), "mine");
  run(["add", "-p", "456", "-u"], 1);
  rmSync(join(dir, "dirty"));
  run(["add", "-p", "456"], 1);
  expect(run(["add", "-p", "456", "-u"], 1).stderr).toContain("--no-setup");
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(initial);
  run(["add", "-p", "456", "-u", "--no-install"]);
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(latest);
  expect(git("-C", dir, "rev-parse", "HEAD")).toBe(latest);
});

test("an ordinary pr branch never qualifies for PR actions", () => {
  remote();
  publish();
  git("branch", "pr/456");
  run(["add", "--pr", "456"], 1);
  run(["add", "pr/456", "--no-open"]);
  run(["remove", "-p", "456", "-y"], 1);
  expect(existsSync(join(trees, "pr/456"))).toBeTrue();
});

test("target settings override personal setup, partial selection runs in order without trust", async () => {
  config({ postCreateCommands: ["touch first", "touch second"] });
  git("add", ".worktree.json");
  git("commit", "-qm", "config");
  git("branch", "example");
  config({ postCreateCommands: ["touch wrong"] });
  run(["add", "example"], 1);
  await terminal(
    ["add", "example", "--no-open"],
    [
      [trust, down.repeat(2) + enter],
      ["Which commands should run?", " " + enter],
    ],
  );
  expect(existsSync(join(trees, "example/first"))).toBeFalse();
  expect(existsSync(join(trees, "example/second"))).toBeTrue();
  expect(existsSync(join(trees, "example/wrong"))).toBeFalse();
  git("branch", "another");
  run(["add", "another"], 1);
});

test("external PR actions start unchecked and approval is revision-specific", async () => {
  remote();
  config({ postCreateCommands: ["touch ran"] });
  const head = publish();
  run(["add", "-p", "456"], 1);
  await terminal(["add", url], [["Which actions would you like to allow?", enter]]);
  expect(existsSync(join(trees, "pr/456/ran"))).toBeFalse();
  expect(existsSync(join(home, "opened"))).toBeFalse();
  run(["remove", "-p", "456", "-y"]);
  env.META = JSON.stringify({
    headRefOid: head,
    isCrossRepository: false,
    headRepositoryOwner: { login: "acme" },
    headRepository: { name: "shop" },
    state: "OPEN",
    title: "Search",
  });
  await terminal(["add", "--pr", "456", "--no-open"], [[trust, enter]]);
  expect(existsSync(join(trees, "pr/456/ran"))).toBeTrue();
});

test("picker chooses a single available branch and existing worktrees skip setup", async () => {
  git("branch", "available");
  await terminal(
    ["add", "--no-open"],
    [
      ["Which branch would you like to check out?", enter],
      ["Continue with this worktree?", enter],
    ],
  );
  config({ postCreateCommands: ["false"] });
  run(["add", "available", "--no-open"]);
});

test("invalid inputs, symlinked parents and occupied destinations are blocked", () => {
  for (const args of [
    ["-i", "--print-path"],
    ["--update", "--no-update"],
    ["x", "y"],
    ["-p", "0"],
    ["--pr", "1", "x"],
    ["--no-open", "-e", "auto"],
    ["https://github.com/foo/bar/issues/1"],
  ])
    run(["add", ...args], 2);
  git("branch", "empty");
  mkdirSync(join(trees, "empty"), { recursive: true });
  run(["add", "empty"], 1);
  git("branch", "link/branch");
  symlinkSync(home, join(trees, "link"));
  run(["add", "link/branch"], 1);
  expect(existsSync(join(home, "branch"))).toBeFalse();
});

test("remote selection rejects ambiguity, missing upstream and silent retargeting", () => {
  remote();
  publish("refs/heads/topic");
  git("remote", "add", "second", join(home, "upstream"));
  const message = run(["add", "topic"], 1).stderr;
  expect(message).toContain("refs/remotes/origin/topic");
  expect(message).toContain("refs/remotes/second/topic");
  run(["add", "topic", "-r", "second", "--no-open"]);
  run(["rm", "-ky", "topic"]);
  run(["add", "origin/topic"], 1);
  git("-C", join(home, "upstream"), "update-ref", "-d", "refs/heads/topic");
  expect(run(["add", "topic"], 1).stderr).toContain("upstream is unavailable");
  expect(git("rev-parse", "--symbolic-full-name", "topic@{u}")).toBe("refs/remotes/second/topic");
  run(["add", "topic", "--no-open", "--no-update"]);
});

test("a PR revision mismatch or closed review stops before creating a branch", () => {
  remote();
  const old = git("rev-parse", "HEAD");
  const head = publish();
  env.META = JSON.stringify({ headRefOid: old });
  expect(run(["add", url], 1).stderr).toContain("PR head changed");
  env.META = JSON.stringify({ headRefOid: head, state: "CLOSED" });
  expect(run(["add", url], 1).stderr).toContain("closed");
  expect(git("branch", "--list", "pr/456")).toBe("");
  expect(existsSync(trees)).toBeFalse();
});

test("review removal accepts a clean PR missing from every remote-tracking ref and preserves siblings", () => {
  remote();
  publish();
  git("checkout", "-q", "--detach", "HEAD~1");
  git("branch", "-f", "main", "HEAD");
  run(["add", url, "--no-open"]);
  mkdirSync(join(trees, "pr/other"));
  expect(run(["rm", "-an"]).stdout).toContain("1 worktree and 1 local branch would be removed");
  run(["rm", "-ay"]);
  expect(existsSync(join(trees, "pr/456"))).toBeFalse();
  expect(existsSync(join(trees, "pr/other"))).toBeTrue();
});

test("failed setup retains the checked-out branch, path-only mode prints nothing on failure", async () => {
  git("branch", "topic");
  config({ postCreateCommands: ["false"] });
  await terminal(
    ["add", "topic", "--no-open"],
    [
      [trust, enter],
      ["How would you like to continue?", down.repeat(2) + enter],
    ],
    3,
  );
  expect(git("-C", join(trees, "topic"), "branch", "--show-current")).toBe("topic");
  expect(run(["add", "unknown", "--print-path"], 1).stdout).toBe("");
});

test("ignored personal files block review updates before changing the checkout", () => {
  remote();
  writeFileSync(join(repo, ".gitignore"), ".env\n");
  git("add", ".gitignore");
  const previous = publish();
  run(["add", "-p", "456", "--no-open"]);
  const file = join(trees, "pr/456/.env");
  writeFileSync(file, "personal");
  writeFileSync(join(repo, ".env"), "incoming");
  git("add", "-f", ".env");
  publish();
  expect(run(["add", "-p", "456", "-u", "--no-open"], 1).stderr).toContain("ignored file");
  expect(read(file)).toBe("personal");
  expect(git("rev-parse", "pr/456")).toBe(previous);
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(previous);
});

test("sync protects recorded PRs while ordinary branches named pr/N remain eligible", async () => {
  remote();
  const reviewed = publish();
  run(["add", "-p", "456", "--no-open"]);
  git("worktree", "add", "-q", "-b", "pr/789", join(trees, "pr/789"));
  git("commit", "--allow-empty", "-qm", "new base");
  const latest = git("rev-parse", "HEAD");
  const flags = ["--base", "main", "--no-fetch", "--no-open"];
  const reviewDir = join(trees, "pr/456");
  expect(run(["sync", "-an", ...flags]).stdout).toContain("Excluded pr/456");
  expect(run(["sync", "pr/456", ...flags], 1).stderr).toContain("worktree add --pr 456");
  expect(run(["sync", ...flags], 1, reviewDir).stderr).toContain("worktree add --pr 456");
  const picker = await terminal(["sync", "-i", ...flags], [["PR review", "\x03"]], 130);
  expect(picker).toContain("pr/456");
  expect(run(["sync", "--all", ...flags]).stdout).toContain("Excluded pr/456");
  expect(git("rev-parse", "pr/789")).toBe(latest);
  expect(git("rev-parse", "pr/456")).toBe(reviewed);
  expect(git("config", "branch.pr/456.worktreePrHead")).toBe(reviewed);
  run(["rm", "-ky", "pr/789"]);
  expect(run(["sync", "--all", ...flags]).stdout).toContain("No eligible worktrees");
  const update = publish();
  run(["add", "-p", "456", "-u", "--no-open"]);
  expect(git("rev-parse", "pr/456")).toBe(update);
});

test("PR selectors use Git's first fetch URL and ignore extra fetch and push URLs", () => {
  remote();
  const head = publish();
  const other = "https://github.com/acme/other.git";
  git("remote", "set-url", "--add", "origin", other);
  git("remote", "set-url", "--push", "origin", other);
  const before = git("show-ref");
  expect(run(["add", url.replace("shop", "other")], 1).stderr).toContain(
    "No matching GitHub remote",
  );
  expect(git("show-ref")).toBe(before);
  expect(existsSync(join(home, "gh.log"))).toBeFalse();
  expect(run(["add", "-p", "456", "-n"]).stdout).toContain(url);
  run(["add", url, "--no-open"]);
  expect(git("rev-parse", "pr/456")).toBe(head);
  expect(git("config", "branch.pr/456.worktreePrUrl")).toBe(url);
  run(["rm", url.replace("shop", "other"), "-y"], 1);
  run(["rm", url, "-y"]);
});

test("PR matching respects Git URL rewrites before fetching", () => {
  remote();
  publish();
  git("remote", "set-url", "origin", "https://github.com/acme/alias.git");
  git("config", "url.git@github.com:acme/shop.git.insteadOf", "https://github.com/acme/alias.git");
  run(["add", url.replace("shop", "alias")], 1);
  run(["add", url, "--no-open"]);
  expect(git("config", "branch.pr/456.worktreePrUrl")).toBe(url);
});

test("single-branch clones reject an untrackable remote before checkout and accept explicit mappings", () => {
  git("branch", "topic");
  const clone = join(home, "restricted");
  git("clone", "-q", "--single-branch", "-b", "main", repo, clone);
  const args = ["add", "origin/topic", "--no-open"];
  const refs = git("-C", clone, "worktree", "list", "--porcelain");
  const fetch = git("-C", clone, "config", "--get-all", "remote.origin.fetch");
  expect(run(args, 1, clone).stderr).toContain("Cannot track origin/topic");
  expect(run([...args, "--no-fetch", "--dry-run"], 1, clone).stderr).toContain(
    "remote.origin.fetch",
  );
  expect(git("-C", clone, "branch", "--list", "topic")).toBe("");
  expect(git("-C", clone, "worktree", "list", "--porcelain")).toBe(refs);
  expect(git("-C", clone, "config", "--get-all", "remote.origin.fetch")).toBe(fetch);
  expect(existsSync(clone + "-worktrees")).toBeFalse();
  git("-C", clone, "remote", "set-branches", "--add", "origin", "topic");
  run(args, 0, clone);
  expect(git("-C", clone, "rev-parse", "--symbolic-full-name", "topic@{u}")).toBe(
    "refs/remotes/origin/topic",
  );
});

test("remote tracking rejects excluded and ambiguous mappings before creating a worktree", () => {
  remote();
  const branch = "feature/search";
  publish("refs/heads/" + branch);
  const check = () => {
    const { stderr } = run(["add", "origin/" + branch, "--no-fetch", "--no-open"], 1);
    expect(git("branch", "--list", branch)).toBe("");
    expect(existsSync(trees)).toBeFalse();
    return stderr;
  };
  git("config", "--add", "remote.origin.fetch", "^refs/heads/feature/*");
  expect(check()).toContain("exclude feature/search");
  git(
    "config",
    "--replace-all",
    "remote.origin.fetch",
    "+refs/heads/feature/*:refs/remotes/origin/feature/*",
  );
  git("remote", "add", "second", join(home, "upstream"));
  git("config", "remote.second.fetch", "+refs/heads/other:refs/remotes/origin/feature/search");
  expect(check()).toContain("Conflicting fetch rules");
  git("config", "remote.second.fetch", "+refs/heads/*:refs/remotes/second/*");
  run(["add", "origin/" + branch, "--no-fetch", "--no-open"]);
  expect(git("rev-parse", "--symbolic-full-name", branch + "@{u}")).toBe(
    "refs/remotes/origin/" + branch,
  );
});
