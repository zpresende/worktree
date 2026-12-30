import { afterEach, beforeEach, setDefaultTimeout } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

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
async function terminal(args: string[], steps: Step[], status = 0, launcher = cli, cols = 90) {
  let output = "",
    offset = 0,
    step = 0;
  const decoder = new TextDecoder();
  const proc = Bun.spawn([launcher, ...args], {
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
          term.write(next[1]);
        }
      },
    },
  });
  // A shell session can invoke the CLI several times. Match the session limit in cd.test.ts.
  const timer = setTimeout(() => proc.kill(), launcher === cli ? 12000 : 25000);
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

export function setupCheckout() {
  setDefaultTimeout(40000);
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
    writeFileSync(
      join(home, "gh"),
      '#!/bin/sh\necho called >> "$HOME/gh.log"\nprintf %s "$META"\n',
      {
        mode: 0o755,
      },
    );
    git("init", "-q", "-b", "main");
    git("commit", "--allow-empty", "-qm", "initial");
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));
}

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

export {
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
  trust,
  url,
  remote,
  publish,
  cli,
};
