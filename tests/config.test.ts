import { afterEach, beforeEach, expect, test } from "bun:test";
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
import { globalConfig, projectConfig } from "../src/config/schema";

const cli = resolve(
  import.meta.dir,
  "..",
  process.env.TEST_COMPILED === "1" ? "dist/worktree" : "worktree",
);
let home: string, repo: string, globalPath: string, local: string;
let env: Record<string, string>;

function run(cwd: string, ...args: string[]) {
  const proc = Bun.spawnSync(args, { cwd, env, stdin: "ignore" });
  const stderr = proc.stderr.toString();
  if (!proc.success) throw new Error(stderr);
  return { stdout: proc.stdout.toString(), stderr };
}
const git = (...args: string[]) => run(repo, "git", ...args);
const config = (cwd = repo, ...args: string[]) => run(cwd, cli, "config", ...args);
function writeGlobal(values: object) {
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  writeFileSync(globalPath, JSON.stringify(values));
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-config-")));
  repo = join(home, "sample repo");
  mkdirSync(repo);
  globalPath = join(home, ".config/worktree/config.json");
  local = join(repo, ".worktree.json");
  const editor = join(home, "zed");
  writeFileSync(editor, '#!/bin/sh\ntouch "$HOME/editor-launched"\n', { mode: 0o755 });
  env = {
    HOME: home,
    PATH: process.env.PATH!,
    EDITOR: editor,
    NO_COLOR: "1",
    GIT_CONFIG_NOSYSTEM: "1",
  };
  git("init", "-q", "-b", "main");
  git(
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.com",
    "commit",
    "-qm",
    "base",
    "--allow-empty",
  );
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

test("a fresh project explains defaults before listing settings and identifies the detected branch", () => {
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  const { stdout, stderr } = config();
  expect(stderr).toBe("");
  const header = stdout.split("◇  Editor")[0];
  expect(header).toContain("No configuration files found. Using built-in defaults.");
  expect(header).toContain("Run worktree setup to configure this project.");
  expect(stdout.match(/Using built-in defaults/g)).toHaveLength(1);
  expect(stdout).toMatch(/editor +auto \(Zed\) +Default/);
  expect(stdout).toMatch(/baseBranch +origin\/main +Detected/);
  expect(existsSync(local)).toBeFalse();
  expect(existsSync(globalPath)).toBeFalse();
});

test("explicit values keep their source even when they match automatic choices", () => {
  writeFileSync(local, JSON.stringify({ editor: "auto", baseBranch: "main" }));
  const output = config().stdout;
  expect(output.split("◇  Editor")[0]).toContain("~/sample repo/.worktree.json");
  expect(output).not.toContain("Run worktree setup");
  expect(output).toMatch(/editor +auto \(Zed\) +Project/);
  expect(output).toMatch(/baseBranch +main +Project/);
  const global = config(repo, "--global").stdout;
  expect(global).toContain("No global configuration found.");
  expect(global).toContain("Run worktree setup --global");
  expect(global).not.toContain("Detected");
});

test("outside Git, config shows all defaults without creating files or starting an editor", () => {
  const { stdout, stderr } = config(home);
  expect(stderr).toBe("");
  expect(stdout).toContain("Run worktree setup --global");
  for (const key of Object.keys(projectConfig.shape)) expect(stdout).toContain(key);
  expect(stdout).toMatch(/editor +auto \(Zed\) +Default/);
  expect(stdout).toMatch(/noTicketLabel +Not set +Default/);
  expect(stdout).toMatch(/maxSlugLength +50 +Default/);
  expect(stdout).toMatch(/baseBranch +Auto-detect +Default/);
  expect(stdout).toMatch(/postCreateCommands +0 commands +Default/);
  expect(existsSync(join(home, ".config"))).toBeFalse();
  expect(existsSync(join(home, "editor-launched"))).toBeFalse();
});

test("global view ignores even an unreadable project file and lists only global keys", () => {
  writeGlobal({ editor: "zed", maxSlugLength: 75 });
  symlinkSync(join(home, "missing"), local);
  const { stdout, stderr } = config(repo, "--global");
  expect(stderr).toBe("");
  expect(stdout.split("◇  Editor")[0]).toContain("~/.config/worktree/config.json");
  expect(stdout).not.toContain("Run worktree setup");
  expect(stdout).toMatch(/maxSlugLength +75 +Global/);
  for (const key of Object.keys(globalConfig.shape)) expect(stdout).toContain(key);
  expect(stdout).toMatch(/fetchBeforeCreate +true +Default/);
  expect(stdout).not.toContain("baseBranch");
  expect(stdout).not.toContain("ticketPrefix");
  expect(stdout).not.toContain("noTicketLabel");
  expect(() => config()).toThrow("regular config file");
});

test("nested directory resolves overrides, explicit default values and inherited fields without side effects", () => {
  writeFileSync(join(home, "code"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  env.PATH = home + ":" + env.PATH;
  writeGlobal({
    editor: "code",
    openInEditor: true,
    editorWindow: "existing",
    branchTypes: ["fix"],
    maxSlugLength: 72,
  });
  const data = JSON.stringify({
    openInEditor: false,
    branchTypes: ["docs", "test"],
    maxSlugLength: 50,
    noTicketLabel: null,
    ticketPrefix: "ACME",
    postCreateCommands: ["touch UNEXPECTED", "npm ci"],
  });
  writeFileSync(local, data);
  const nested = join(repo, "subdirectory");
  mkdirSync(nested);
  const { stdout, stderr } = config(nested);
  expect(stderr).toBe("");
  expect(stdout).toContain("Configuration · sample repo");
  expect(stdout).toContain("~/sample repo/.worktree.json");
  expect(stdout).toMatch(/editor +code +Global/);
  expect(stdout).toMatch(/editorWindow +existing +Global/);
  expect(stdout).toMatch(/openInEditor +false +Project/);
  expect(stdout).toMatch(/branchTypes +docs, test +Project/);
  expect(stdout).toMatch(/maxSlugLength +50 +Project/);
  expect(stdout).toMatch(/noTicketLabel +Not set +Project/);
  expect(stdout).toMatch(/ticketPrefix +ACME +Project/);
  expect(stdout).toMatch(/postCreateCommands +2 commands +Project/);
  expect(stdout).not.toContain("touch UNEXPECTED");
  expect(stdout).toMatch(/baseBranch +main +Detected/);
  expect(readFileSync(local, "utf8")).toBe(data);
  expect(existsSync(join(repo, "UNEXPECTED"))).toBeFalse();
  expect(existsSync(join(nested, "UNEXPECTED"))).toBeFalse();
});

test("invalid settings fall back individually and project-only settings stay local", () => {
  writeGlobal({ maxSlugLength: 80, noTicketLabel: "GLOBAL", editor: "zed" });
  writeFileSync(
    local,
    JSON.stringify({ maxSlugLength: 0, noTicketLabel: "bad label", baseBranch: "release" }),
  );
  const { stdout, stderr } = config();
  expect(stderr).toContain("positive whole number");
  expect(stderr).toContain("Set this in .worktree.json");
  expect(stderr).toContain("NO-TICKET");
  expect(stdout).toMatch(/maxSlugLength +80 +Global/);
  expect(stdout).toMatch(/noTicketLabel +Not set +Default/);
  expect(stdout).toMatch(/baseBranch +release +Project/);
});

test("linked worktrees prefer local settings and only fall back to a personal main config", () => {
  const linked = join(home, "linked");
  git("worktree", "add", "-qb", "linked", linked);
  git("update-ref", "refs/remotes/origin/develop", "HEAD");
  writeFileSync(
    local,
    JSON.stringify({ editor: "zed", noTicketLabel: "NO-JIRA", postCreateCommands: ["npm ci"] }),
  );
  const personal = config(linked).stdout;
  expect(personal).toContain("~/sample repo/.worktree.json");
  expect(personal).toMatch(/baseBranch +origin\/develop +Detected/);
  expect(personal).toMatch(/noTicketLabel +NO-JIRA +Project/);
  expect(personal).toMatch(/postCreateCommands +1 command +Project/);
  git("add", ".worktree.json");
  expect(config(linked).stdout).not.toContain("NO-JIRA");
  writeFileSync(
    join(linked, ".worktree.json"),
    JSON.stringify({ editor: "zed", noTicketLabel: "NO-TICKET" }),
  );
  const own = config(linked).stdout;
  expect(own).toContain("~/linked/.worktree.json");
  expect(own).toMatch(/noTicketLabel +NO-TICKET +Project/);
  expect(existsSync(globalPath)).toBeFalse();
});
