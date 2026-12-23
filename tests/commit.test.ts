import { afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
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
function run(args: string[], expected = 0, cwd = repo, command = "commit") {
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
  picker = "Which changes would you like to commit?";
async function terminal(args: string[], steps: [string, string, (() => void)?][], expected = 0) {
  let output = "",
    offset = 0,
    step = 0;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([cli, "commit", ...args], {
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
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-commit-")));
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
  git("switch", "-qc", "feature/ACME-123-add-search");
  writeFileSync(join(repo, ".git/info/exclude"), ".worktree.json\n");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const review = "What would you like to do?";
const write = (name: string, text = "changed") => writeFileSync(join(repo, name), text);
const staged = () => git("diff", "--cached", "--name-only");
const log = () => git("log", "-1", "--format=%B");
const index = () => readFileSync(join(repo, ".git/index"));
const hook = (name: string, script: string) =>
  writeFileSync(join(repo, ".git/hooks", name), "#!/bin/sh\n" + script + "\n", { mode: 0o755 });
const head = () => git("rev-parse", "HEAD");

test("staged only, --all and --dry-run from a subdirectory", () => {
  write("staged");
  git("add", "staged");
  write("tracked");
  write(".env.local");
  write("new file");
  write(":(glob)*");
  rmSync(join(repo, ".gitignore"));
  // Keep the ignored file excluded even with .gitignore deleted.
  write(".git/info/exclude", ".env.local\n");
  const dir = join(repo, "nested");
  mkdirSync(dir);
  const old = index(),
    tip = head();
  const objects = () => readdirSync(join(repo, ".git/objects"), { recursive: true }).sort();
  const before = objects();
  hook("pre-commit", "touch ran");
  const preview = run(["-anv", "Add search"], 0, dir).stdout;
  expect(preview).toContain("feat(ACME-123): Add search");
  expect(preview).toContain("new file");
  expect(preview).not.toContain("A  " + repo + "/.env.local");
  expect(index()).toEqual(old);
  expect(head()).toBe(tip);
  expect(objects()).toEqual(before);
  expect(existsSync(join(repo, "ran"))).toBeFalse();
  rmSync(join(repo, ".git/hooks/pre-commit"));
  run(["Add search"], 0, dir);
  expect(log()).toBe("feat(ACME-123): Add search");
  expect(git("diff", "--name-only", "HEAD^", "HEAD")).toBe("staged");
  expect(run(["Add search"], 1).stderr).toContain("Nothing staged");
  run(["-a", "fix", "Handle empty results"], 0, dir);
  expect(log()).toBe("fix(ACME-123): Handle empty results");
  expect(git("diff", "--name-only", "HEAD^", "HEAD").split("\n").sort()).toEqual([
    ".gitignore",
    ":(glob)*",
    "new file",
    "tracked",
  ]);
  expect(git("status", "--short")).toBe("");
});

test("partially staged changes never silently expand", async () => {
  write("tracked", "first");
  git("add", "tracked");
  write("tracked", "second");
  write("another");
  expect(run(["-a", "both"], 1).stderr).toContain("partially staged");
  expect(run(["-an", "both"]).stdout).toContain("Decision required");
  await terminal(["-a", "both"], [["Which changes should be included", enter]]);
  expect(git("show", "HEAD:tracked")).toBe("first");
  expect(git("show", "HEAD:another")).toBe("changed");
  write("tracked", "third");
  git("add", "tracked");
  write("tracked", "fourth");
  await terminal(["-a", "both"], [["Which changes should be included", down + enter]]);
  expect(git("show", "HEAD:tracked")).toBe("fourth");
});

test("type mapping, ticket positions, configuration inheritance and literal values", () => {
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  writeFileSync(
    join(home, ".config/worktree/config.json"),
    JSON.stringify({
      commitTypeMap: { feature: "build", maintenance: "ci" },
      commitTicketPosition: "prefix",
    }),
  );
  config({ commitTypeMap: { feature: "test" }, maxCommitSubjectLength: 12, ticketPrefix: "xyz" });
  const cfg = run([], 0, repo, "config").stdout;
  expect(cfg).toMatch(/feature → test +Project/);
  expect(cfg).toMatch(/maintenance → ci +Global/);
  expect(cfg).toMatch(/hotfix → fix +Default/);
  write("tracked");
  git("add", "tracked");
  expect(run(["-n", "Example"]).stdout).toContain("test: ACME-123 Example");
  config({ commitTicketPosition: "suffix", maxCommitSubjectLength: null });
  expect(run(["-n", "-s", "api", "Example"]).stdout).toContain("build(api): Example (ACME-123)");
  config({ ticketPrefix: "xyz", commitTicketPosition: "scope", maxCommitSubjectLength: 12 });
  const result = run([
    "-t",
    "456",
    "-s",
    "api",
    "--breaking",
    "--body",
    "line 1\n\nline 2",
    "feat",
    "Don't $(touch BAD)",
  ]);
  expect(result.stderr).toContain("recommended maximum 12");
  expect(log()).toBe("feat(api)!: Don't $(touch BAD) (XYZ-456)\n\nline 1\n\nline 2");
  expect(existsSync(join(repo, "BAD"))).toBeFalse();
});

test("rejects conflicting flags and invalid configuration before touching Git", () => {
  write("tracked");
  git("add", "tracked");
  const old = index();
  for (const flags of [
    ["--all", "--staged"],
    ["--ticket", "abc-1", "--no-ticket"],
    ["--no-edit"],
    ["--amend", "--no-edit", "--body", "body"],
    ["--allow-published-amend"],
    ["--amend", "--allow-base-commit"],
    ["-i"],
    ["--force"],
    ["-s", "bad)"],
    ["-t", "12"],
    ["bad", "msg"],
    ["a", "b", "c"],
  ])
    run(flags, 2);
  config({ commitTypes: [] });
  expect(run(["msg"], 2).stderr).toContain("commitTypes");
  expect(index()).toEqual(old);
});

test("hook failure preserves the real index and hook fixes, --no-verify still runs prepare-commit-msg", () => {
  write("tracked");
  git("add", "tracked");
  write("extra");
  const old = index(),
    tip = head();
  hook("pre-commit", "git diff --cached --name-only >&2\necho fix >> extra\ngit add extra\nexit 1");
  const failure = run(["-a", "Try"], 1);
  expect(failure.stderr).toContain("extra");
  expect(head()).toBe(tip);
  expect(index()).toEqual(old);
  expect(readFileSync(join(repo, "extra"), "utf8")).toContain("fix");
  hook("commit-msg", "exit 1");
  hook("prepare-commit-msg", 'echo "hook subject" > "$1"');
  hook("post-commit", "echo done >&2");
  const result = run(["--no-verify", "--staged", "Retry"]);
  expect(result.stdout).toContain("hook subject");
  expect(result.stderr).toContain("done");
  expect(git("status", "--short")).toBe("?? extra");
});

test("amend preserves author, body and trailers and checks other remote refs", () => {
  write("original");
  git("add", "original");
  git(
    "commit",
    "--author=Someone <someone@example.com>",
    "-qm",
    "fix(api)!: Old (ACME-42)\n\nBody\n\nSigned-off-by: Someone <someone@example.com>",
  );
  write("tracked");
  expect(run(["--amend", "New"], 1).stderr).toContain("allow-published-amend");
  git("update-ref", "refs/remotes/team/release", head());
  expect(run(["--amend", "New"], 1).stderr).toContain("team/release");
  run(["--amend", "--allow-published-amend", "New"]);
  const original = log();
  expect(original).toBe(
    "fix(api)!: New (ACME-42)\n\nBody\n\nSigned-off-by: Someone <someone@example.com>",
  );
  expect(git("show", "HEAD:tracked")).toBe("initial");
  expect(git("log", "-1", "--format=%an")).toBe("Someone");
  git("add", "tracked");
  run(["--amend", "--allow-published-amend", "--no-edit"]);
  expect(log()).toBe(original);
  expect(git("show", "HEAD:tracked")).toBe("changed");
  expect(run(["--amend", "--no-edit"], 1).stderr).toContain("No changes");
});

test("base, operation, detached and clean checkout protections", () => {
  expect(run(["msg"], 1).stderr).toContain("clean");
  git("switch", "main");
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  write("tracked");
  git("add", "tracked");
  expect(run(["fix", "msg"], 1).stderr).toContain("allow-base-commit");
  run(["--allow-base-commit", "fix", "msg"]);
  expect(run(["--amend", "--allow-published-amend", "msg"], 1).stderr).toContain("base branch");
  write(".git/MERGE_HEAD", head() + "\n");
  expect(run(["fix", "msg"], 1).stderr).toContain("merge --continue");
  rmSync(join(repo, ".git/MERGE_HEAD"));
  git("switch", "--detach", "-q");
  expect(run(["fix", "msg"], 1).stderr).toContain("Detached");
});

test("linked checkout uses its own index and ignores sibling changes", () => {
  const path = add("maintenance/NO-JIRA-update");
  write("tracked");
  git("add", "tracked");
  writeFileSync(join(path, "file"), "linked");
  const before = index(),
    tip = head();
  run(["-a", "Update"], 0, path);
  expect(git("-C", path, "log", "-1", "--format=%s")).toBe("chore(no-jira): Update");
  expect(git("-C", path, "status", "--short")).toBe("");
  expect(head()).toBe(tip);
  expect(index()).toEqual(before);
});

test("guided picker, suggested text and review preserve unselected untracked files", async () => {
  write("tracked");
  write("extra");
  await terminal(
    [],
    [
      [picker, enter],
      ["Commit message", "\t" + enter],
      [review, enter],
    ],
  );
  expect(log()).toBe("feat(ACME-123): add search");
  expect(git("status", "--short")).toBe("?? extra");
});

test("deselecting a staged file leaves its changes staged", async () => {
  write("tracked");
  write("another");
  git("add", ".");
  await terminal(
    ["-i", "Message"],
    [
      [review, down.repeat(3) + enter],
      [picker, " " + enter],
      [review, enter],
    ],
  );
  expect(staged()).toBe("another");
  expect(git("show", "HEAD:tracked")).toBe("changed");
});

test("stale review and Ctrl+C cannot apply selection", async () => {
  write("tracked");
  const before = index(),
    tip = head();
  await terminal(["-ai", "Message"], [[review, enter, () => write("tracked", "different")]], 1);
  await terminal(["-ai", "Message"], [[review, "\x03"]], 130);
  expect(head()).toBe(tip);
  expect(index()).toEqual(before);
});

test("failed post-commit reports partial success without repeating the commit", () => {
  hook("post-commit", "echo notification failed >&2\nexit 12");
  write("tracked", "new value");
  const result = run(["-a", "--no-ticket", "Done"], 3);
  expect(result.stdout).toContain("Commit created");
  expect(result.stderr).toContain("post-commit hook failed");
  expect(log()).toBe("feat: Done");
  expect(git("status", "--short")).toBe("");
  expect(git("rev-list", "--count", "HEAD")).toBe("2");
});

test("unborn checkout, custom type list, merge tips and nonconventional messages", () => {
  git("switch", "--orphan", "experiment/plain");
  config({ commitTypes: ["custom"], commitTypeMap: { experiment: "custom" } });
  write("first", "first revision");
  expect(run(["-a", "feat", "wrong type"], 2).stderr).toContain("custom");
  run(["-a", "Initial revision"]);
  expect(log()).toBe("custom: Initial revision");
  git("commit", "--amend", "-qm", "Legacy subject\n\nfree-form body");
  write("first", "second revision");
  git("add", "first");
  run(["--amend", "--no-edit", "--allow-published-amend"]);
  expect(log()).toBe("Legacy subject\n\nfree-form body");
  git("merge", "main", "--allow-unrelated-histories", "-qm", "merge");
  expect(run(["--amend", "subject"], 1).stderr).toContain("merge commit");
});

test("unpublished tip ahead of upstream amends locally and never pushes", () => {
  const remote = join(home, "remote");
  git("clone", "-q", "--bare", repo, remote);
  git("-C", remote, "symbolic-ref", "HEAD", "refs/heads/main");
  git("remote", "add", "origin", remote);
  git("fetch", "-q", "origin");
  git("branch", "--set-upstream-to", "origin/feature/ACME-123-add-search");
  const before = head();
  write("file");
  run(["-a", "One"]);
  const result = run(["--amend", "Two"]);
  expect(result.stdout).toContain("git push");
  expect(log()).toBe("feat(ACME-123): Two");
  expect(git("-C", remote, "rev-parse", "refs/heads/feature/ACME-123-add-search")).toBe(before);
});

test("review allows editing details and backing out without staging", async () => {
  write("tracked", "some change");
  const before = index(),
    tip = head();
  await terminal(
    ["-ai", "Message"],
    [
      [review, down.repeat(2) + enter],
      ["Which detail would you like to edit?", "\x1b"],
      [review, down.repeat(4) + enter],
    ],
    1,
  );
  expect(index()).toEqual(before);
  expect(head()).toBe(tip);
  await terminal(
    ["-ai", "Message"],
    [
      [review, down.repeat(2) + enter],
      ["Which detail would you like to edit?", down.repeat(2) + enter],
      ["Scope (leave blank to omit)", "app" + enter],
      [review, enter],
    ],
  );
  expect(log()).toBe("feat(app): Message (ACME-123)");
});

test("dry runs leave hooks and staging alone for a rename and a selected deletion", () => {
  git("mv", "tracked", "new name");
  rmSync(join(repo, ".gitignore"));
  hook("post-index-change", "touch unexpected");
  hook("pre-commit", "touch unexpected");
  const before = index();
  const result = run(["-an", "Move file"]);
  expect(result.stdout).toContain("tracked → new name");
  expect(result.stdout).toContain("D  .gitignore");
  expect(index()).toEqual(before);
  expect(existsSync(join(repo, "unexpected"))).toBeFalse();
});

test("direct terminal mode skips prompts and a guided message-only amend leaves edits unstaged", async () => {
  write("tracked", "new value");
  await terminal(["-a", "Old"], []);
  write("tracked", "separate edit");
  await terminal(
    ["--amend", "--allow-published-amend"],
    [
      [review, enter],
      ["Which detail would you like to edit?", down + enter],
      // The menu also contains "Commit message". Wait for the editable preview.
      ["→ feat(ACME-123): Old", "er" + enter],
      [review, enter],
    ],
  );
  expect(log()).toBe("feat(ACME-123): Older");
  expect(git("show", "HEAD:tracked")).toBe("new value");
  expect(git("status", "--short")).toBe("M tracked");
});

test("selecting a deletion leaves unchecked files in the replacement directory untracked", async () => {
  rmSync(join(repo, "tracked"));
  mkdirSync(join(repo, "tracked"));
  write("tracked/draft.txt", "private draft");
  const output = await terminal(
    ["Replace file"],
    [
      [picker, enter],
      [review, enter],
    ],
  );
  expect(output.split("Review commit").at(-1)).not.toContain("draft.txt");
  expect(git("diff", "--name-status", "HEAD^", "HEAD")).toBe("D\ttracked");
  expect(git("status", "--short", "-uall")).toBe("?? tracked/draft.txt");
  expect(readFileSync(join(repo, "tracked/draft.txt"), "utf8")).toBe("private draft");
});

test("replacing a file with selected children commits only those children", async () => {
  rmSync(join(repo, "tracked"));
  mkdirSync(join(repo, "tracked"));
  write("tracked/a", "chosen");
  write("tracked/b", "left out");
  await terminal(
    ["Replace file"],
    [
      [picker, down + " " + enter],
      [review, enter],
    ],
  );
  expect(git("show", "HEAD:tracked/a")).toBe("chosen");
  expect(git("status", "--short", "-uall")).toBe("?? tracked/b");
});

test("selecting a child cannot implicitly delete its unchecked parent", async () => {
  rmSync(join(repo, "tracked"));
  mkdirSync(join(repo, "tracked"));
  write("tracked/draft.txt");
  const before = index(),
    tip = head();
  const output = await terminal(["Add draft"], [[picker, " " + down + " " + enter]], 1);
  expect(output).toContain("selection would also change tracked");
  expect(head()).toBe(tip);
  expect(index()).toEqual(before);
});

test("deselecting a staged parent deletion cannot silently drop a selected child", async () => {
  rmSync(join(repo, "tracked"));
  mkdirSync(join(repo, "tracked"));
  write("tracked/new", "replacement");
  write("unrelated");
  git("add", "-A");
  const before = index(),
    tip = head();
  const output = await terminal(
    ["-i", "Replace file"],
    [
      [review, down.repeat(3) + enter],
      [picker, " " + enter],
    ],
    1,
  );
  expect(output).toContain("Cannot include the staged change to tracked/new");
  expect(head()).toBe(tip);
  expect(index()).toEqual(before);
});

test("dry runs skip required clean filters while real commits apply them", () => {
  write(".git/info/attributes", "*.example filter=Case.Sensitive\n");
  git("config", "filter.Case.Sensitive.clean", 'echo ran >> "$HOME/clean"; tr a-z A-Z');
  git("config", "filter.Case.Sensitive.required", "true");
  write("new file.example", "example");
  const before = index(),
    tip = head();
  const preview = run(["-anv", "Add example"]);
  expect(existsSync(join(home, "clean"))).toBeFalse();
  expect(preview.stdout).toContain("new file.example");
  expect(preview.stderr).toContain("filter");
  expect(index()).toEqual(before);
  expect(head()).toBe(tip);
  run(["-a", "Add example"]);
  expect(existsSync(join(home, "clean"))).toBeTrue();
  expect(git("show", "HEAD:new file.example")).toBe("EXAMPLE");
});

test("dry runs disable process filters during status checks as well as staging", () => {
  write("other", "staged");
  git("add", "other");
  git("config", "--global", "filter.preview.process", 'touch "$HOME/process"; exit 1');
  git("config", "--global", "filter.preview.required", "true");
  write(".gitattributes", "tracked filter=preview\n");
  write("tracked", "revised");
  const before = index();
  expect(run(["-n", "Preview staged"]).stdout).toContain("other");
  expect(run(["-an", "Preview all"]).stdout).toContain("M  tracked");
  expect(index()).toEqual(before);
  expect(existsSync(join(home, "process"))).toBeFalse();
});

test("plain-text amendment edits require a type and appear in the final subject", async () => {
  write("tracked");
  git("commit", "-qam", "Old subject");
  const editPrompt = "Which detail would you like to edit?";
  await terminal(
    ["--amend", "--allow-published-amend"],
    [
      [review, enter],
      [editPrompt, down.repeat(2) + enter],
      ["Scope (leave", "ui" + enter],
      ["Choose a commit type to include", enter],
      [review, down + enter],
      [editPrompt, down.repeat(3) + enter],
      ["Ticket (leave", "ACME-42" + enter],
      [review, down + enter],
      [editPrompt, down.repeat(5) + enter],
      ["Mark as a breaking", down + enter],
      [review, enter],
    ],
  );
  expect(log()).toBe("feat(ui)!: Old subject (ACME-42)");
});
