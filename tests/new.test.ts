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
import { branchName, parseInputs, ticketId } from "../src/new/naming";
import { defaults, defaultDirectory } from "../src/config/schema";

setDefaultTimeout(20000);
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
  const proc = Bun.spawnSync([cli, "new", ...args], { cwd, env, stdin: "ignore", timeout: 12000 });
  const stdout = proc.stdout.toString(),
    stderr = proc.stderr.toString();
  if (proc.exitCode !== status)
    throw new Error(`Expected ${status}, got ${proc.exitCode}: ${stdout} ${stderr}`);
  return { stdout, stderr };
}
const enter = "\r",
  down = "\x1b[B",
  trust = "Run these commands in the new worktree?",
  recover = "How would you like to continue?";
type Step = [string, string, (() => void)?];
async function terminal(args: string[], steps: Step[], status = 0) {
  let output = "",
    offset = 0,
    step = 0;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([cli, "new", ...args], {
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
          next[2]?.();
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
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-new-")));
  repo = join(home, "shop's repo");
  trees = repo + "-worktrees";
  mkdirSync(repo);
  env = {
    HOME: home,
    PATH: process.env.PATH!,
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
  git("init", "-q", "-b", "main");
  git("commit", "--allow-empty", "-qm", "initial");
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("ticket parsing and normalization share the same branch generator", () => {
  const values = {
    ...defaults,
    worktreeDirectory: defaultDirectory,
    postCreateCommands: [],
    postSyncCommands: [],
    baseBranch: "main",
    noTicketLabel: null,
  };
  expect(parseInputs(["feature", "Add search"])).toEqual({
    type: "feature",
    ticket: undefined,
    title: "Add search",
  });
  for (const [type, input, title, branch] of [
    ["feature", "1234", "ACME-1234 [FE] Add search", "feature/ACME-1234-add-search"],
    ["fix", "abc-42", "[FE][B2B] Fix user's profile", "fix/ABC-42-fix-users-profile"],
    ["chore", "no-jira", "Update React & TypeScript", "chore/NO-JIRA-update-react-and-typescript"],
    ["feature", "", "Adicionar validação de endereço", "feature/adicionar-validacao-de-endereco"],
    [
      "maintenance",
      "no-ticket",
      "Upgrade Node.js to v22.1.0",
      "maintenance/upgrade-node-js-to-v22-1-0",
    ],
    ["fix", "abc-42", "ABC-420 fix ABC-42", "fix/ABC-42-abc-420-fix-abc-42"],
  ] as const) {
    const ticket = ticketId(input, "ACME");
    expect(
      branchName(
        { type, ticket, title },
        { ...values, noTicketLabel: input === "no-jira" ? "NO-JIRA" : null },
      ).branch,
    ).toBe(branch);
  }
  for (const [title, slug] of [
    ["one two three", "one-two"],
    ["verylongword", "verylon"],
    ["one longer", "one"],
  ] as const) {
    expect(branchName({ type: "fix", ticket: "", title }, { ...values, maxSlugLength: 7 })).toEqual(
      { branch: "fix/" + slug, shortened: true },
    );
  }
});

test("help and incompatible options work outside Git", () => {
  expect(run(["--help"], 0, home).stdout).toContain("Examples:");
  for (const args of [
    ["--base", "main", "--from-current"],
    ["--fetch", "--no-fetch"],
    ["--no-open", "--open"],
    ["--new-window", "--reuse-window"],
    ["--no-open", "--editor", "code"],
    ["--no-open", "--new-window"],
    ["--no-open", "--reuse-window"],
  ]) {
    expect(run(args, 2, home).stderr).toContain("Cannot combine");
  }
  run(["--wat"], 2, home);
  run(["feature", "search"], 1, home);
});

test("defaults create a separate branch without touching staged or untracked changes", () => {
  writeFileSync(join(repo, "file"), "staged");
  git("add", "file");
  writeFileSync(join(repo, "file"), "unstaged");
  const sub = join(repo, "sub");
  mkdirSync(sub);
  const before = git("status", "--porcelain");
  const { stdout } = run(["feature", "Add search", "--print-path", "--verbose"], 0, sub);
  expect(stdout).toBe(join(trees, "feature/add-search") + "\n");
  expect(existsSync(join(home, "opened"))).toBeFalse();
  expect(git("branch", "--show-current")).toBe("main");
  expect(git("status", "--porcelain")).toBe(before);
  expect(git("for-each-ref", "--format=%(upstream)", "refs/heads/feature/add-search")).toBe("");
  expect(existsSync(join(stdout.trim(), "file"))).toBeFalse();
  expect(existsSync(join(home, ".config"))).toBeFalse();
  expect(run(["feature", "Add search"], 1).stderr).toContain(
    "../shop's repo-worktrees/feature/add-search",
  );
  expect(run(["feature", "Add search", "--verbose"], 1).stderr).toContain(stdout.trim());
});

test("dry runs show nearby paths relative to the invocation directory and preserve every segment", () => {
  const args = ["feature", "ACME-123", "Add search", "--dry-run", "--no-open"];
  const branch = "feature/ACME-123-add-search";
  const preview = run(args).stdout;
  expect(preview).toContain("Directory  ../shop's repo-worktrees/" + branch);
  expect(preview).not.toContain(home);
  expect(run([...args, "--verbose"]).stdout).toContain("Directory  " + join(trees, branch));
  const sub = join(repo, "src");
  mkdirSync(sub);
  config({ worktreeDirectory: "src/trees" });
  expect(run(args, 0, sub).stdout).toContain("Directory  ./trees/" + branch);
  config({ worktreeDirectory: "trees" });
  expect(run(args, 0, sub).stdout).toContain("Directory  ../trees/" + branch);
  config({ worktreeDirectory: home + "-other/trees" });
  expect(run(args, 0, sub).stdout).toContain("Directory  " + home + "-other/trees/" + branch);
});

test("distant home paths use a tilde and the suggested cd works with spaces and quotes", () => {
  const sub = join(repo, "src", "nested");
  mkdirSync(sub, { recursive: true });
  const { stdout } = run(["fix", "Login", "--no-open"], 0, sub);
  expect(stdout).toContain("Directory  ~/shop's repo-worktrees/fix/login");
  expect(stdout).not.toContain(home);
  const cd = stdout.match(/│  (cd .+)/)?.[1];
  expect(cd).toStartWith("cd ~/");
  const result = Bun.spawnSync(["/bin/sh", "-c", cd + " && pwd"], { env, cwd: sub });
  expect(result.stdout.toString().trim()).toBe(join(trees, "fix/login"));
  const printed = run(["fix", "Another", "--print-path", "--no-open"], 0, sub);
  expect(printed.stdout).toBe(join(trees, "fix/another") + "\n");
});

test("noninteractive usage errors and invalid settings stop before creation", () => {
  for (const args of [
    [],
    ["feature"],
    ["feature", "123"],
    ["feature", "123", "search"],
    ["feat", "search"],
    ["fix", "[tag] !!!"],
    ["fix", "bad-ticket", "title"],
    ["fix", "foo", "--editor", "unknown"],
  ])
    run(args, 2);
  config({ ticketPrefix: "ACME" });
  expect(run(["feature", "Add search"], 2).stderr).toContain("no-ticket");
  config({ fetchBeforeCreate: "false" });
  expect(run(["feature", "Add search"], 2).stderr).toContain("fetchBeforeCreate");
  expect(existsSync(trees)).toBeFalse();
});

test("dry run respects project overrides without writing, trusting, fetching or opening", () => {
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  writeFileSync(
    join(home, ".config/worktree/config.json"),
    JSON.stringify({ maxSlugLength: 7, branchTypes: ["other"] }),
  );
  config({ ticketPrefix: "ACME", branchTypes: ["task"], postCreateCommands: ["touch ran"] });
  git("remote", "add", "origin", join(home, "missing"));
  const { stdout } = run(["task", "12", "Add new search", "--dry-run"]);
  expect(stdout).toContain("task/ACME-12-add-new");
  expect(stdout).toContain("Fetch      origin");
  expect(stdout).toContain("touch ran");
  expect(stdout).toContain("approval required");
  expect(existsSync(join(home, ".config/worktree/trust"))).toBeFalse();
  expect(existsSync(join(home, "opened"))).toBeFalse();
  expect(existsSync(trees)).toBeFalse();
  expect(git("branch", "--format=%(refname:short)")).toBe("main");
});

test("linked and detached checkouts resolve the correct HEAD and personal settings", () => {
  const linked = join(home, "other");
  git("worktree", "add", "-q", "-b", "dev", linked);
  git("-C", linked, "commit", "--allow-empty", "-qm", "unpublished");
  git("-C", linked, "switch", "--detach", "-q");
  const dir = join(linked, "inside");
  mkdirSync(dir);
  config({ ticketPrefix: "EX", openInEditor: false });
  run(["fix", "1", "first"], 0, dir);
  run(["fix", "2", "second", "--from-current"], 0, dir);
  expect(git("rev-parse", "fix/EX-1-first")).toBe(git("rev-parse", "main"));
  expect(git("rev-parse", "fix/EX-2-second")).toBe(git("rev-parse", "dev"));
  expect(existsSync(join(trees, "fix/EX-2-second"))).toBeTrue();
  expect(existsSync(join(home, "opened"))).toBeFalse();
});

test("only fetch eligible bases, respect cached refs and recheck remote collisions", () => {
  const remote = join(home, "remote");
  git("clone", "-q", "--bare", repo, remote);
  git("remote", "add", "upstream", remote);
  git("remote", "add", "origin", join(home, "missing"));
  config({ openInEditor: false, fetchBeforeCreate: false });
  run(["fix", "one", "--base", "upstream/main", "--fetch"]);
  git("push", "-q", "upstream", "main:refs/heads/fix/taken");
  git("update-ref", "-d", "refs/remotes/upstream/fix/taken");
  expect(run(["fix", "taken", "--base", "upstream/main", "--fetch"], 1).stderr).toContain(
    "upstream/fix/taken",
  );
  git("remote", "set-url", "upstream", join(home, "offline"));
  expect(run(["fix", "two", "--base", "upstream/main", "--fetch"], 1).stderr).toContain(
    "--no-fetch",
  );
  expect(run(["fix", "two", "--base", "upstream/main"], 0).stderr).toContain("cached");
  run(["fix", "three", "--base", "main", "--fetch"]);
  run(["fix", "four", "--base", "absent"], 1);
  expect(git("branch", "--show-current")).toBe("main");
});

test("exact, duplicate, stale and occupied destinations preserve existing data", () => {
  config({ openInEditor: false });
  git("branch", "fix/ACME-12-old");
  git("update-ref", "refs/remotes/origin/fix/ACME-12-old", "HEAD");
  run(["fix", "ACME-123", "new"]);
  const args = ["fix", "ACME-12", "new"];
  const { stderr } = run(args, 1);
  expect(stderr.match(/fix\/ACME-12-old/g)).toHaveLength(1);
  run([...args, "--allow-duplicate-ticket"]);
  expect(run(["fix", "ACME-12", "old", "--allow-duplicate-ticket"], 1).stderr).toContain(
    "Local branch",
  );
  rmSync(join(trees, "fix/ACME-12-new"), { recursive: true });
  expect(run(args, 1).stderr).toContain("prune --dry-run");
  mkdirSync(join(trees, "fix/occupied"));
  run(["fix", "occupied"], 1);
  symlinkSync(join(home, "missing"), join(trees, "fix/link"));
  run(["fix", "link"], 1);
  expect(git("branch", "--list", "fix/link", "fix/occupied")).toBe("");
});

test("interactive previews, editing, cancellation and explicit ticket skip", async () => {
  config({ ticketPrefix: "ACME", noTicketLabel: "NONE", openInEditor: false });
  const review = "Create this worktree?";
  const text = await terminal(
    [],
    [
      ["Which type of branch", enter],
      ["Ticket number", "12" + enter],
      ["Branch title", "Search" + enter],
      [review, down + enter],
      ["What would you like to edit?", down + enter],
      ["Ticket number", "\x15" + enter],
      [review, enter],
    ],
  );
  expect(text).toContain("../shop's repo-worktrees/feature/ACME-12-search");
  expect(text).toContain("Directory  ../shop's repo-worktrees/feature/NONE-search");
  expect(git("branch", "--list", "feature/NONE-search")).toContain("feature/NONE-search");
  await terminal(
    ["fix", "no-ticket"],
    [
      ["Branch title", "Search" + enter],
      [review, down.repeat(2) + enter],
    ],
    1,
  );
  expect(existsSync(join(trees, "fix"))).toBeFalse();
});

test("approval is scoped to the ordered commands, setup state persists and stdout is isolated", async () => {
  const commands = [
    "export TEST_VALUE=ok",
    'printf "%s" "$TEST_VALUE" > result',
    "echo child-output",
  ];
  config({ postCreateCommands: commands });
  expect(run(["fix", "one"], 1).stderr).toContain("--no-setup");
  expect(existsSync(trees)).toBeFalse();
  await terminal(["fix", "one"], [[trust, "\x1b[A".repeat(2) + enter]]);
  expect(read(join(trees, "fix/one/result"))).toBe("ok");
  const { stdout, stderr } = run(["fix", "two", "--print-path", "--verbose"]);
  expect(stdout).toBe(join(trees, "fix/two") + "\n");
  expect(stderr).toContain("child-output");
  config({ postCreateCommands: commands.reverse() });
  run(["fix", "three"], 1);
  run(["fix", "three", "--no-setup"]);
  expect(existsSync(join(trees, "fix/three/result"))).toBeFalse();
});

test("retry only the failed step, skip continues and stop preserves the worktree", async () => {
  config({
    postCreateCommands: [
      "echo once >> count",
      "test -e tried || (touch tried; echo oops >&2; false)",
      "touch done",
    ],
  });
  const text = await terminal(
    ["fix", "retry"],
    [
      [trust, "\x1b[A".repeat(2) + enter],
      [recover, down + enter],
    ],
  );
  expect(text).toContain("oops");
  expect(read(join(trees, "fix/retry/count"))).toBe("once\n");
  await terminal(["fix", "skip"], [[recover, "\x1b[A" + enter]], 3);
  expect(existsSync(join(trees, "fix/skip/done"))).toBeTrue();
  expect(read(join(home, "opened"))).toBe(join(trees, "fix/skip"));
  const result = run(["fix", "stop", "--print-path"], 3);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("oops");
  expect(existsSync(join(trees, "fix/stop/tried"))).toBeTrue();
  expect(existsSync(join(trees, "fix/stop/done"))).toBeFalse();
});

test("editor failure is only a warning, with a copyable quoted command", () => {
  env.EXIT_EDITOR = "1";
  const { stdout, stderr } = run(["chore", "test"]);
  expect(stderr).toContain("Could not open");
  expect(stdout).toContain("cd '");
  expect(stdout).toContain("'\\''");
});

test("missing Node versions require explicit installation and propagate to the editor", async () => {
  writeFileSync(join(repo, ".nvmrc"), "22");
  git("add", ".nvmrc");
  git("commit", "-qm", "node version");
  mkdirSync(join(home, ".nvm"));
  writeFileSync(
    join(home, ".nvm/nvm.sh"),
    `
nvm(){
  if [ "$1" = install ]; then touch installed; return 0; fi
  if [ ! -f installed ]; then echo "N/A: version not installed"; return 3; fi
  export NVM_BIN="node-$(cat .nvmrc)"
}
`,
  );
  writeFileSync(env.EDITOR!, '#!/bin/sh\nprintf "%s" "$NVM_BIN" > "$HOME/editor-node"\n');
  config({ postCreateCommands: ["nvm use", 'echo "$NVM_BIN" > version'] });
  const prompt = "The requested Node version is missing";
  await terminal(
    ["feature", "stop"],
    [
      [trust, "\x1b[A".repeat(2) + enter],
      [prompt, enter],
    ],
    3,
  );
  expect(existsSync(join(trees, "feature/stop/installed"))).toBeFalse();
  await terminal(["feature", "install"], [[prompt, "\x1b[A".repeat(2) + enter]]);
  expect(read(join(trees, "feature/install/version"))).toBe("node-22\n");
  expect(read(join(home, "editor-node"))).toBe("node-22");
});

test("interrupting a running command leaves the worktree and suppresses editor launch", async () => {
  config({ postCreateCommands: ["sleep 15", "touch done"] });
  const text = await terminal(
    ["fix", "interrupt"],
    [
      [trust, down.repeat(2) + enter],
      ["[1/2] sleep 15", "\x03"],
    ],
    130,
  );
  expect(text).toContain("Worktree creation interrupted");
  expect(existsSync(join(trees, "fix/interrupt/.git"))).toBeTrue();
  expect(existsSync(join(trees, "fix/interrupt/done"))).toBeFalse();
  expect(existsSync(join(home, "opened"))).toBeFalse();
});

test("a shell exit stops setup and commands cannot consume later instructions", async () => {
  config({ postCreateCommands: ["read input || touch eof", "exit 0", "touch never"] });
  await terminal(["fix", "exited"], [[trust, down.repeat(2) + enter]], 3);
  expect(existsSync(join(trees, "fix/exited/eof"))).toBeTrue();
  expect(existsSync(join(trees, "fix/exited/never"))).toBeFalse();
});

test("auto detection honors editor window flags without probing on dry runs", () => {
  const editor = join(home, "zed");
  env.EDITOR = editor;
  writeFileSync(
    editor,
    `#!/bin/sh
if [ "$1" = --help ]; then touch "$HOME/probed"; echo --new --existing; exit 0; fi
printf "%s" "$1" > "$HOME/window"
`,
    { mode: 0o755 },
  );
  config({ openInEditor: false });
  run(["feature", "test", "--new-window", "--dry-run"]);
  expect(existsSync(join(home, "probed"))).toBeFalse();
  run(["feature", "test", "--new-window"]);
  expect(read(join(home, "window"))).toBe("--new");
  run(["feature", "reuse", "--reuse-window"]);
  expect(read(join(home, "window"))).toBe("--existing");
});

test("fetch detects a new origin base and leaves local commits untouched", () => {
  const remote = join(home, "remote");
  git("clone", "-q", "--bare", repo, remote);
  const initial = git("rev-parse", "HEAD");
  git("remote", "add", "origin", remote);
  git("commit", "--allow-empty", "-qm", "local tip");
  run(["chore", "automatic", "--no-open"]);
  expect(git("rev-parse", "chore/automatic")).toBe(initial);
  expect(git("rev-parse", "main")).not.toBe(initial);
  expect(git("for-each-ref", "--format=%(upstream)", "refs/heads/chore/automatic")).toBe("");
});

test("a failing post-checkout hook reports a preserved worktree", () => {
  writeFileSync(
    join(repo, ".git/hooks/post-checkout"),
    "#!/bin/sh\necho 'checkout hook failed' >&2\nexit 1\n",
    { mode: 0o755 },
  );
  const { stderr } = run(["feature", "example", "--no-open"], 3);
  expect(stderr).toContain("checkout hook failed");
  expect(stderr).toContain("incomplete setup");
  expect(existsSync(join(trees, "feature/example/.git"))).toBeTrue();
});

test("invalid destination parents are caught before Git creates any files", () => {
  symlinkSync(join(repo, ".git"), join(home, "metadata"));
  config({ worktreeDirectory: "../metadata/trees", openInEditor: false });
  run(["chore", "broken", "--dry-run"], 2);
  expect(existsSync(join(repo, ".git/trees"))).toBeFalse();
});

test("declining trust, duplicate tickets or a prompt leaves no worktree", async () => {
  config({ postCreateCommands: ["touch pending"], openInEditor: false });
  await terminal(["fix", "example"], [[trust, down + enter]], 1);
  git("branch", "task/fix-ACME-42-other");
  await terminal(
    ["feature", "ACME-42", "example"],
    [["Create another branch for this ticket?", enter]],
    1,
  );
  await terminal(["feature"], [["Ticket ID (optional)", "\x03"]], 130);
  expect(existsSync(trees)).toBeFalse();
});

test("skip setup and selecting individual commands leave project trust unchanged", async () => {
  config({ postCreateCommands: ["touch first", "touch second"], openInEditor: false });
  await terminal(["fix", "skip"], [[trust, enter]]);
  expect(existsSync(join(trees, "fix/skip/first"))).toBeFalse();
  await terminal(
    ["fix", "subset"],
    [
      [trust, "\x1b[A" + enter],
      ["Which commands should run?", " " + enter],
    ],
  );
  expect(existsSync(join(trees, "fix/subset/first"))).toBeFalse();
  expect(existsSync(join(trees, "fix/subset/second"))).toBeTrue();
  run(["fix", "unapproved"], 1);
  expect(run(["fix", "unapproved", "-nv"]).stdout).toContain(trees);
  expect(run(["fix", "unapproved", "-n", "--print-path"]).stdout).toBe(
    join(trees, "fix/unapproved") + "\n",
  );
  run(["fix", "unapproved", "--no-setup", "--print-path", "-e", "auto"]);
  expect(read(join(home, "opened"))).toBe(join(trees, "fix/unapproved"));
});

test("changing the invoking branch during setup approval stops creation and trust", async () => {
  config({ postCreateCommands: ["touch ran"], openInEditor: false });
  const output = await terminal(
    ["fix", "example", "--from-current"],
    [
      [
        trust,
        "\x1b[A".repeat(2) + enter,
        () => {
          git("switch", "-qc", "other");
        },
      ],
    ],
    1,
  );
  expect(output).toContain("changed after selection");
  expect(git("branch", "--list", "fix/example")).toBe("");
  expect(existsSync(join(home, ".config/worktree/trust"))).toBeFalse();
});

test("changing creation commands during approval stops before creating a branch", async () => {
  config({ postCreateCommands: ["touch original"], openInEditor: false });
  const output = await terminal(
    ["fix", "example"],
    [
      [
        trust,
        "\x1b[A".repeat(2) + enter,
        () => config({ postCreateCommands: ["touch replacement"] }),
      ],
    ],
    1,
  );
  expect(output).toContain("commands changed after review");
  expect(git("branch", "--list", "fix/example")).toBe("");
  expect(existsSync(join(home, ".config/worktree/trust"))).toBeFalse();
});

test("guided collision recovery can edit, check out and reopen an existing branch", async () => {
  git("branch", "feature/taken");
  const input: Step[] = [["Branch title", "taken" + enter]];
  const args = ["feature", "no-ticket"];
  await terminal(args, [
    ...input,
    ["Edit branch details", enter],
    ["What would you like to edit?", down.repeat(2) + enter],
    ["feature/taken", "\x15fresh" + enter],
    ["Create this worktree?", enter],
  ]);
  expect(existsSync(join(trees, "feature/fresh/.git"))).toBeTrue();
  const tip = git("rev-parse", "feature/taken");
  await terminal(
    [...args, "--no-open"],
    [
      ...input,
      ["Check out the existing branch", down + enter],
      ["Continue with this worktree?", enter],
    ],
  );
  const directory = join(trees, "feature/taken");
  expect(git("-C", directory, "rev-parse", "HEAD")).toBe(tip);
  await terminal(args, [...input, ["Open existing worktree", down + enter]]);
  expect(read(join(home, "opened"))).toBe(directory);
  expect(git("branch", "--show-current")).toBe("main");
});

test("Escape revisits a prefilled title and Ctrl+C leaves the draft uncreated", async () => {
  const text = await terminal(
    ["feature", "no-ticket"],
    [
      ["Branch title", "Original" + enter],
      ["Create this worktree?", "\x1b"],
      ["feature/original", "\x03"],
    ],
    130,
  );
  expect(text).toContain("Worktree creation interrupted.");
  expect(text).not.toContain("✗");
  expect(existsSync(trees)).toBeFalse();
});

test("untrusted commands default to skip and a failed step defaults to stopping before retry", async () => {
  config({ postCreateCommands: ["echo attempt >> log; false", "touch next"], openInEditor: false });
  await terminal(["fix", "skip"], [[trust, enter]]);
  expect(existsSync(join(trees, "fix/skip/log"))).toBeFalse();
  const text = await terminal(
    ["fix", "stop"],
    [
      [trust, down.repeat(2) + enter],
      [recover, enter],
    ],
    3,
  );
  expect(text.indexOf("Retrying may repeat")).toBeGreaterThan(-1);
  expect(text.indexOf("Retrying may repeat")).toBeLessThan(text.indexOf(recover));
  expect(text).toContain("Setup incomplete");
  expect(text).not.toContain("Completed in");
  expect(read(join(trees, "fix/stop/log"))).toBe("attempt\n");
  expect(existsSync(join(trees, "fix/stop/next"))).toBeFalse();
});

test("Escape from approval revisits creation review without saving trust or creating a checkout", async () => {
  config({ postCreateCommands: ["touch ran"], openInEditor: false });
  const output = await terminal(
    ["feature", "no-ticket"],
    [
      ["Branch title", "example" + enter],
      ["Create this worktree?", enter],
      [trust, "\x1b[A" + enter],
      ["Which commands should run?", "\x1b"],
      [trust, "\x1b"],
      ["Create this worktree?", down.repeat(2) + enter],
    ],
    1,
  );
  expect(output).toContain("Cancelled.");
  expect(output).not.toContain("✗");
  expect(existsSync(trees)).toBeFalse();
  expect(existsSync(join(home, ".config/worktree/trust"))).toBeFalse();
});

test("case-only collisions follow the filesystem, including packed branches", () => {
  git("branch", "feature/Search");
  const insensitive = existsSync(join(repo, ".git", "head"));
  for (const packed of [false, true]) {
    if (packed) git("pack-refs", "--all");
    const args = ["feature", "Search", "--no-open"];
    if (!insensitive) {
      run([...args, "--dry-run"]);
      continue;
    }
    for (const options of [["--dry-run"], []]) {
      const result = run([...args, ...options], 1);
      expect(result.stderr).toContain("feature/Search");
      expect(result.stderr).not.toContain("Checkout incomplete");
    }
    expect(existsSync(trees)).toBeFalse();
    expect(git("branch", "--format=%(refname:short)")).toBe("feature/Search\nmain");
  }
  if (!insensitive) run(["feature", "Search", "--no-open"]);
});
