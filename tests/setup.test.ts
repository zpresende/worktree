import { afterAll, afterEach, beforeEach, expect, setDefaultTimeout, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { stripVTControlCharacters } from "node:util";

// Some tests run the full wizard and reopen the saved file in a second process.
setDefaultTimeout(15000);
const root = resolve(import.meta.dir, "..");
const cli =
  process.env.TEST_COMPILED === "1" ? [join(root, "dist/worktree")] : [join(root, "worktree")];
const down = "\x1b[B";
const up = "\x1b[A";
const enter = "\r";
type Step = [prompt: string, keys: string];
const editorPrompt = "Which editor do you prefer?";
const fallback: Step = ["Fallback editor (for terminals outside an editor)", enter];
const windowPrompt = "Which window should the editor use for new worktrees?";
const typesPrompt = "Which branch types should be available?";
const customTypesPrompt = "Enter custom branch types (separate with commas)";
const right = "\x1b[C";
const left = "\x1b[D";
const savePrompt = "Save this configuration?";
const scopePrompt = "Where should your editor settings and branch types apply?";
const projectOnly: Step = [scopePrompt, down + enter];
const bothPrompt = "Save both configurations?";
const save: Step = [savePrompt, enter];
const saveAndOpen: Step = [savePrompt, down + enter];
const cancel: Step = [savePrompt, down.repeat(2) + enter];
const personal: Step = ["Who is the project configuration for?", enter];
const commands: Step = ["Which commands should run after each new worktree is created?", enter];
const globalPrompt = "Which preferences should this project use?";
const customizePrompt = "Which preferences would you like to customize?";
const inherit: Step = [globalPrompt, enter];
const override: Step = [globalPrompt, down + enter];
const basePrompt = "Which base branch should new worktrees use?";
const directoryPrompt = "Where should new worktrees be created?";
const labelPrompt = "Branch label for work without a ticket (optional)";
function details(prefix = "", label = ""): Step[] {
  return [
    [directoryPrompt, enter],
    ["Ticket prefix", prefix + enter],
    ...(prefix ? [[labelPrompt, label + enter] as Step] : []),
  ];
}

let home: string, repo: string, config: string, local: string, exclude: string, opened: string;
let env: Record<string, string>;
const read = (file: string) => readFileSync(file, "utf8");
const json = (file: string) => JSON.parse(read(file));

function git(...args: string[]) {
  const proc = Bun.spawnSync(["git", ...args], { cwd: repo, env });
  if (!proc.success) throw new Error(proc.stderr.toString());
  return proc.stdout.toString().trim();
}

beforeEach(() => {
  home = realpathSync(mkdtempSync(join(tmpdir(), "worktree-test-")));
  repo = join(home, "sample repo");
  mkdirSync(repo);
  config = join(home, ".config/worktree/config.json");
  local = join(repo, ".worktree.json");
  exclude = join(repo, ".git/info/exclude");
  opened = join(home, "opened");
  const editor = join(home, "editor");
  writeFileSync(editor, '#!/bin/sh\nprintf "%s" "$1" > "$HOME/opened"\n', { mode: 0o755 });
  env = {
    HOME: home,
    PATH: process.env.PATH!,
    EDITOR: editor,
    TERM: "xterm-256color",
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

// Reuse each executable so its first launch happens outside the CLI's timed editor probe.
const tools = mkdtempSync(join(tmpdir(), "worktree test tools-"));
afterAll(() => rmSync(tools, { recursive: true, force: true }));

function fakeEditor(name: string, help = "") {
  env.TEST_EDITOR_HELP = help;
  const path = join(tools, name);
  if (existsSync(path)) return path;
  writeFileSync(
    path,
    `#!/bin/sh
if [ "$1" = "--help" ]; then
  echo "$TEST_EDITOR_HELP"
  exit 0
fi
printf "%s" "$1" > "$HOME/opened"
printf "%s\\n" "$1" >> "$HOME/opened-log"
`,
    { mode: 0o755 },
  );
  const probe = Bun.spawnSync([path, "--help"], { cwd: repo, env });
  expect(probe.success).toBeTrue();
  expect(probe.stdout.toString().trim()).toBe(help);
  return path;
}

function standaloneProject(...baseSteps: Step[]): Step[] {
  env.EDITOR = `"${fakeEditor("zed")}"`;
  return [
    projectOnly,
    [editorPrompt, down + enter],
    ["Automatically open new worktrees in Zed?", down + enter],
    [typesPrompt, enter],
    ...baseSteps,
    ...details(),
  ];
}

function allProjects(): Step[] {
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  return [
    [scopePrompt, enter],
    [editorPrompt, enter],
    fallback,
    ["Automatically open new worktrees", enter],
    [windowPrompt, down + enter],
    [typesPrompt, enter],
    ...details("ACME"),
  ];
}

function writeGlobal(settings: object) {
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  writeFileSync(config, JSON.stringify(settings));
}

// Interact with the actual CLI, sending keys only once the next prompt is visible.
async function run(
  steps: Step[],
  opts: {
    global?: boolean;
    noOpen?: boolean;
    cwd?: string;
    status?: number;
    beforeConfirm?: () => void;
  } = {},
) {
  const args = [...cli, "setup"];
  if (opts.global) args.push("--global");
  if (opts.noOpen) args.push("--no-open");
  const decoder = new TextDecoder();
  let output = "";
  let step = 0;
  let offset = 0;
  const proc = Bun.spawn(args, {
    cwd: opts.cwd ?? repo,
    env,
    terminal: {
      cols: 80,
      rows: 36,
      data(terminal, bytes) {
        output += decoder.decode(bytes, { stream: true });
        const screen = stripVTControlCharacters(output.slice(offset));
        // The host may have only the test editor installed.
        if (
          steps[step] === fallback &&
          screen.includes("as the fallback editor for standalone terminals.")
        ) {
          step++;
        }
        const next = steps[step];
        if (next && screen.includes(next[0])) {
          offset = output.length;
          step++;
          if (next[0] === bothPrompt) opts.beforeConfirm?.();
          terminal.write(next[1]);
        }
      },
    },
  });
  const timer = setTimeout(() => proc.kill(), 7000);
  try {
    const status = await proc.exited;
    const text = stripVTControlCharacters(output);
    if (status !== (opts.status ?? 0) || step !== steps.length) {
      throw new Error(`CLI exited ${status}, step ${step}/${steps.length}: ${text.slice(-1200)}`);
    }
    return text;
  } finally {
    clearTimeout(timer);
    proc.terminal?.close();
  }
}

test("global setup runs outside Git and reopens without rewriting", async () => {
  const zed = fakeEditor("zed", "-n, --new  -e, --existing");
  env.EDITOR = `"${zed}"`;
  const output = await run(
    [
      [editorPrompt, enter],
      fallback,
      ["Automatically open new worktrees in your editor?", enter],
      [windowPrompt, down.repeat(2) + enter],
      [typesPrompt, down + " " + enter],
      saveAndOpen,
    ],
    { global: true, cwd: home },
  );
  expect(output).toContain("Auto-detect (Zed)");
  expect(output).not.toContain(scopePrompt);
  expect(output).not.toContain("The fallback editor is used");
  expect(output).toContain("Use the editor's default");
  expect(output).toContain("Reuse an existing window");
  expect(output).toContain("Open in a new window");
  expect(output).toContain("Review your configuration");
  expect(output).toContain("~/.config/worktree/config.json");
  expect(output).toContain('"openInEditor": true');
  expect(output).toContain('"editorWindow": "new"');
  expect(output).toContain('"branchTypes": [');
  expect(output).toMatch(/● Save\r?\n│  ○ Save and open\r?\n│  ○ Cancel/);
  expect(output).toContain("Setup complete.");
  expect(output).not.toContain(config);
  const original = read(config);
  expect(json(config)).toEqual({
    editor: "auto",
    fallbackEditor: "zed",
    openInEditor: true,
    editorWindow: "new",
    branchTypes: ["feature", "chore", "maintenance"],
  });
  expect(read(opened)).toBe(config);
  unlinkSync(opened);

  const reopened = await run([], { global: true });
  expect(reopened).toContain("Using existing configuration: ~/.config/worktree/config.json");
  expect(reopened).not.toContain("Setup complete.");
  expect(read(opened)).toBe(config);
  expect(read(config)).toBe(original);
  expect(existsSync(local)).toBeFalse();
});

test("first setup previews, saves and opens both files with preferences only in the global file", async () => {
  const before = read(exclude);
  const stateAtReview: (boolean | string)[] = [];
  const output = await run([...allProjects(), personal, [bothPrompt, down + enter]], {
    beforeConfirm() {
      stateAtReview.push(existsSync(config), existsSync(local), read(exclude));
    },
  });
  expect(stateAtReview).toEqual([false, false, before]);
  expect(output).toContain("No global configuration found.");
  expect(output).toContain("● All projects (create a global configuration)");
  expect(output).toContain("○ This project only");
  expect(output).toContain("The remaining settings apply only to this project.");
  expect(output).toContain("Run worktree config to see all settings");
  expect(output).toContain(labelPrompt);
  expect(output).toContain("→ ../sample repo-worktrees");
  expect(output).toContain("Press Enter to skip");
  expect(output).toContain("No commands detected.");
  expect(output).toContain("Just me (ignore .worktree.json locally)");
  expect(output).toContain("My team (share .worktree.json by committing it)");
  expect(output).toContain("Git will ignore .worktree.json locally.");
  expect(output).not.toContain(globalPrompt);
  const review = output.slice(output.indexOf("Global configuration"), output.indexOf(bothPrompt));
  const [globalPreview, projectPreview] = review.split("Project configuration");
  expect(globalPreview).toContain("~/.config/worktree/config.json");
  expect(globalPreview).toContain('"fallbackEditor": "zed"');
  expect(globalPreview).not.toContain('"ticketPrefix"');
  expect(projectPreview).toContain("~/sample repo/.worktree.json");
  expect(projectPreview).toContain('"baseBranch": "main"');
  expect(projectPreview).toContain('"worktreeDirectory": "../{repo}-worktrees"');
  expect(projectPreview).toContain('"ticketPrefix": "ACME"');
  expect(projectPreview).toContain('"postCreateCommands": []');
  expect(projectPreview).not.toContain('"branchTypes"');
  expect(json(config)).toEqual({
    editor: "auto",
    fallbackEditor: "zed",
    openInEditor: true,
    editorWindow: "existing",
    branchTypes: ["feature", "fix", "chore", "maintenance"],
  });
  expect(json(local)).toEqual({
    baseBranch: "main",
    worktreeDirectory: "../{repo}-worktrees",
    ticketPrefix: "ACME",
    postCreateCommands: [],
  });
  expect(read(join(home, "opened-log"))).toBe(`${config}\n${local}\n`);
  expect(read(exclude)).toContain("/.worktree.json");
});

test("shared setup can save both files without opening an editor or changing Git rules", async () => {
  const before = read(exclude);
  writeFileSync(join(repo, ".nvmrc"), "22");
  const output = await run(
    [...allProjects(), commands, [personal[0], down + enter], [bothPrompt, enter]],
    { noOpen: true },
  );
  expect(output).not.toContain("Save and open");
  expect(existsSync(opened)).toBeFalse();
  expect(json(config)).not.toHaveProperty("postCreateCommands");
  expect(json(local).postCreateCommands).toEqual(["nvm use"]);
  expect(output).toContain("To share these settings, commit .worktree.json after setup.");
  const commandScreen = output.slice(0, output.indexOf(commands[0]));
  expect(commandScreen).toContain("Setup won't run these commands.");
  expect(read(exclude)).toBe(before);
});

test("team setup warns about ignored configuration before confirmation", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
  writeFileSync(join(repo, ".gitignore"), "/.worktree.json\n");
  const output = await run([inherit, ...details(), [personal[0], down + enter], cancel], {
    status: 1,
  });
  expect(output.slice(0, output.indexOf(savePrompt))).toContain(
    "Git already ignores .worktree.json.",
  );
  expect(output).not.toContain("To share these settings, commit");
  expect(existsSync(local)).toBeFalse();
});

test("cancelling the combined review leaves the home directory and Git rules untouched", async () => {
  const before = read(exclude);
  const output = await run([...allProjects(), personal, [bothPrompt, down.repeat(2) + enter]], {
    status: 1,
  });
  expect(output).toContain("Cancelled. No changes made.");
  expect(existsSync(join(home, ".config"))).toBeFalse();
  expect(existsSync(local)).toBeFalse();
  expect(existsSync(opened)).toBeFalse();
  expect(read(exclude)).toBe(before);
});

for (const scope of ["global", "project"]) {
  test(`combined setup preserves a ${scope} file created during review`, async () => {
    const before = read(exclude);
    const existing = scope === "global" ? config : local;
    await run([...allProjects(), personal, [bothPrompt, down + enter]], {
      status: 1,
      beforeConfirm() {
        if (scope === "global") mkdirSync(join(home, ".config/worktree"), { recursive: true });
        writeFileSync(existing, "created separately");
      },
    });
    expect(read(existing)).toBe("created separately");
    expect(existsSync(scope === "global" ? local : config)).toBeFalse();
    expect(existsSync(opened)).toBeFalse();
    expect(read(exclude)).toBe(before);
  });
}

test("an empty global file stays untouched and missing preferences are saved locally", async () => {
  writeGlobal({});
  const output = await run([...standaloneProject().slice(1), personal, save]);
  expect(output).not.toContain(scopePrompt);
  expect(read(config)).toBe("{}");
  expect(json(local).editor).toBe("zed");
});

test("project setup shows global preferences first and inherits them without copying", async () => {
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  writeGlobal({
    editor: "auto",
    fallbackEditor: "zed",
    openInEditor: true,
    editorWindow: "existing",
    branchTypes: ["feature", "fix"],
  });
  const output = await run([inherit, ...details(), personal, save]);
  expect(output).toContain("Save and open");
  expect(existsSync(opened)).toBeFalse();
  const summary = output.slice(0, output.indexOf(globalPrompt));
  expect(summary).toContain("Global preferences");
  expect(output).not.toContain(scopePrompt);
  expect(summary).toMatch(/Preferred editor +Auto-detect \(Zed\)/);
  expect(summary).toMatch(/Fallback editor +Zed/);
  expect(summary).toMatch(/Open automatically +Yes/);
  expect(summary).toMatch(/Editor window +Existing window/);
  expect(summary).toMatch(/Branch types +feature, fix/);
  expect(summary).not.toContain("Ticket prefix");
  expect(output).not.toContain(labelPrompt);
  expect(output).toContain("Using main as the base branch.");
  expect(output).not.toContain(basePrompt);
  expect(output).not.toContain("Choose another branch…");
  expect(json(local)).toEqual({
    baseBranch: "main",
    worktreeDirectory: "../{repo}-worktrees",
    postCreateCommands: [],
  });
});

test("setup shows an inherited slug limit without prompting for it or copying it", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"], maxSlugLength: 65 });
  const output = await run([inherit, ...details("APP", "NO-JIRA"), personal, save]);
  expect(output).toMatch(/Max slug length +65/);
  expect(json(local).noTicketLabel).toBe("NO-JIRA");
  expect(json(local)).not.toHaveProperty("maxSlugLength");
});

test("both arrow keys move the base branch selection when alternatives exist", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
  git("branch", "develop");
  const output = await run(
    [
      inherit,
      [basePrompt, down],
      ["● Choose another branch…", up],
      ["● Use main", enter],
      ...details(),
      personal,
      save,
    ],
    { noOpen: true },
  );
  expect(output).not.toContain("Select a base branch");
  expect(json(local).baseBranch).toBe("main");
});

test("the detected base prefers origin HEAD, then develop, main and master", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
  for (const name of ["master", "main", "develop", "release"]) {
    git("update-ref", "refs/remotes/origin/" + name, "HEAD");
  }
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
  for (const name of ["release", "develop", "main", "master"]) {
    const output = await run(
      [inherit, [basePrompt, enter], [directoryPrompt, "\x1b"], [basePrompt, "\x03"]],
      {
        status: 130,
      },
    );
    expect(output).toContain(`Use origin/${name} (detected base branch)`);
    git("update-ref", "-d", "refs/remotes/origin/" + name);
  }
  expect(existsSync(local)).toBeFalse();
});

for (const [key, search, branch] of [
  ["\t", "stag", "staging"],
  [right, "release", "upstream/release"],
] as const) {
  test(`search selects ${branch} and directory suggestions stay editable`, async () => {
    writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
    git("branch", "staging");
    git("tag", "irrelevant-tag");
    git("update-ref", "refs/remotes/upstream/release", "HEAD");
    git("symbolic-ref", "refs/remotes/upstream/HEAD", "refs/remotes/upstream/release");
    const output = await run(
      [
        inherit,
        [basePrompt, down + enter],
        ["Select a base branch", search + enter],
        ["Tab or →: edit default • Enter: use default", key],
        ["../{repo}-worktrees", "/team"],
        ["→ ../sample repo-worktrees/team", enter],
        ["Ticket prefix (optional, e.g. ACME for ACME-123)", "ACME" + enter],
        [labelPrompt, "NO-TICKET" + enter],
        personal,
        save,
      ],
      { noOpen: true },
    );
    expect(output).toContain("Choose another branch…");
    expect(output).not.toContain("upstream/HEAD");
    expect(output).not.toContain("irrelevant-tag");
    expect(output).toContain("../sample repo-worktrees/team");
    expect(json(local)).toEqual({
      baseBranch: branch,
      worktreeDirectory: "../{repo}-worktrees/team",
      ticketPrefix: "ACME",
      noTicketLabel: "NO-TICKET",
      postCreateCommands: [],
    });
  });
}

test("branch search rejects a missing name and cancels without saving", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
  git("branch", "release");
  const before = read(exclude);
  await run(
    [
      inherit,
      [basePrompt, down + enter],
      ["Select a base branch", "missing" + enter],
      ["Choose a branch from the list or change your search.", "\x1b"],
      [basePrompt, "\x03"],
    ],
    { status: 130 },
  );
  expect(existsSync(local)).toBeFalse();
  expect(read(exclude)).toBe(before);
});

test("partial preferences prompt only for missing applicable settings before project details", async () => {
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  writeGlobal({ editor: "auto", openInEditor: true });
  const original = read(config);
  const output = await run(
    [
      inherit,
      fallback,
      [windowPrompt, down + enter],
      [typesPrompt, enter],
      ...details(),
      personal,
      save,
    ],
    { noOpen: true },
  );
  const summary = output.slice(0, output.indexOf(globalPrompt));
  expect(summary).not.toContain("Branch types");
  expect(summary).not.toContain("Editor window");
  expect(output).not.toContain("Automatically open new worktrees");
  expect(json(local)).toEqual({
    fallbackEditor: "zed",
    editorWindow: "existing",
    branchTypes: ["feature", "fix", "chore", "maintenance"],
    baseBranch: "main",
    worktreeDirectory: "../{repo}-worktrees",
    postCreateCommands: [],
  });
  expect(read(config)).toBe(original);
});

test("enabling automatic opening makes a missing window preference applicable", async () => {
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  writeGlobal({ editor: "auto", fallbackEditor: "zed", openInEditor: false });
  await run(
    [
      override,
      [customizePrompt, "\x1b[A " + enter],
      ["Automatically open new worktrees", down + enter],
      [windowPrompt, down.repeat(2) + enter],
      [typesPrompt, enter],
      ...details(),
      personal,
      save,
    ],
    { noOpen: true },
  );
  expect(json(local).openInEditor).toBeTrue();
  expect(json(local).editorWindow).toBe("new");
  expect(json(local)).not.toHaveProperty("editor");
});

test("project setup shows the detected editor in the summary and override list", async () => {
  env.VISUAL = `"${fakeEditor("code", "--new-window --reuse-window")}" --wait`;
  writeGlobal({
    editor: "auto",
    openInEditor: true,
    editorWindow: "existing",
    branchTypes: ["fix"],
  });
  const output = await run(
    [
      override,
      [customizePrompt, " " + enter],
      [editorPrompt, enter],
      fallback,
      ...details(),
      personal,
      save,
    ],
    { noOpen: true },
  );
  expect(output).toMatch(/Preferred editor +Auto-detect \(VS Code\)/);
  expect(output).toContain("Review your configuration");
  expect(output).toContain("~/sample repo/.worktree.json");
  expect(output).toContain("Setup complete.");
  expect(output.match(/Auto-detect \(VS Code\)/g)?.length).toBeGreaterThan(1);
  expect(json(local).editor).toBe("auto");
  expect(json(local).fallbackEditor).toBe("code");
});

test("review keeps the full path for a project outside the home directory", async () => {
  // The repository is named "sample repo", a sibling with the same prefix.
  env.HOME = join(home, "sample");
  mkdirSync(env.HOME);
  const output = await run([...standaloneProject(), personal, cancel], { status: 1 });
  // Clack wraps long paths across rows of the review box on smaller terminals.
  expect(output.replaceAll(/ *│\r?\n│  /g, "")).toContain(local);
});

test.skipIf(process.platform !== "darwin")("Zed terminal takes priority over EDITOR", async () => {
  env.__CFBundleIdentifier = "dev.zed.Zed";
  const output = await run([[editorPrompt, "\x1b"]], { global: true, status: 130 });
  expect(output).toContain("Auto-detect (Zed)");
});

test("personal setup detects commands, preserves Git rules and resolves from a linked worktree", async () => {
  writeFileSync(exclude, "# keep this");
  git("update-ref", "refs/remotes/origin/release", "HEAD");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/release");
  writeFileSync(join(repo, ".nvmrc"), "22");
  writeFileSync(join(repo, "pnpm-lock.yaml"), "");
  writeFileSync(join(repo, "package.json"), '{"scripts":{"setup":"touch UNEXPECTED"}}');
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  const output = await run([
    projectOnly,
    [editorPrompt, enter],
    fallback,
    ["Automatically open new worktrees", enter],
    [windowPrompt, down + enter],
    [typesPrompt, enter],
    [basePrompt, enter],
    ...details("ACME"),
    [commands[0], down + " " + enter],
    personal,
    saveAndOpen,
  ]);
  expect(output).toContain("No global configuration found.");
  expect(output).not.toContain(globalPrompt);
  expect(json(local)).toEqual({
    editor: "auto",
    fallbackEditor: "zed",
    openInEditor: true,
    editorWindow: "existing",
    branchTypes: ["feature", "fix", "chore", "maintenance"],
    ticketPrefix: "ACME",
    baseBranch: "origin/release",
    worktreeDirectory: "../{repo}-worktrees",
    postCreateCommands: ["nvm use", "pnpm run setup"],
  });
  expect(existsSync(join(repo, "UNEXPECTED"))).toBeFalse();
  expect(read(exclude).startsWith("# keep this\n")).toBeTrue();
  expect(existsSync(join(repo, ".gitignore"))).toBeFalse();
  expect(git("status", "--porcelain", "--", ".worktree.json")).toBe("");
  expect(existsSync(config)).toBeFalse();
  expect(read(opened)).toBe(local);
  const linked = join(home, "linked");
  git("worktree", "add", "-qb", "test", linked);
  unlinkSync(opened);
  const original = read(local);
  await run([], { cwd: linked });
  expect(read(opened)).toBe(local);
  expect(existsSync(join(linked, ".worktree.json"))).toBeFalse();
  expect(read(local)).toBe(original);
  expect(read(exclude).split("/.worktree.json")).toHaveLength(2);
});

test("shared setup replaces types, omits inherited preferences and warns for tracked configs", async () => {
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  writeGlobal({
    branchTypes: ["fix", "hotfix"],
    editorWindow: "new",
    editor: "zed",
    openInEditor: true,
  });
  const before = read(exclude);
  await run(
    [
      override,
      [customizePrompt, "\x1b[A " + enter],
      [typesPrompt, down + " " + enter],
      ...details(),
      [personal[0], down + enter],
      save,
    ],
    { noOpen: true },
  );
  expect(json(local)).toEqual({
    baseBranch: "main",
    worktreeDirectory: "../{repo}-worktrees",
    branchTypes: ["hotfix"],
    postCreateCommands: [],
  });
  expect(read(exclude)).toBe(before);
  expect(git("status", "--porcelain")).toBe("?? .worktree.json");
  git("add", ".worktree.json");
  expect(await run([], { noOpen: true })).toContain("already tracked");
  expect(read(exclude)).toBe(before);
  expect(existsSync(opened)).toBeFalse();
});

test("cancel and Escape leave both files and Git rules untouched", async () => {
  const before = read(exclude);
  const output = await run([...standaloneProject(), personal, cancel], { status: 1 });
  expect(output).toContain("Review your configuration");
  expect(output).toContain("Cancelled. No changes made.");
  expect(existsSync(opened)).toBeFalse();
  expect(output).not.toContain("Setup complete.");
  expect(existsSync(local)).toBeFalse();
  expect(read(exclude)).toBe(before);
  await run([[editorPrompt, "\x1b"]], { global: true, status: 130 });
  expect(existsSync(config)).toBeFalse();
});

test("linked creation uses main checkout, skips duplicate rule and accepts zero commands", async () => {
  const linked = join(home, "linked");
  git("worktree", "add", "-qb", "linked", linked);
  const before = "# leave alone\n/.worktree.json\n";
  writeFileSync(exclude, before);
  writeFileSync(join(linked, "package-lock.json"), "");
  expect(
    await run(
      [...standaloneProject([basePrompt, enter]), [commands[0], " " + enter], personal, save],
      {
        cwd: linked,
        noOpen: true,
      },
    ),
  ).toContain("npm ci");
  expect(json(local).baseBranch).toBe("main");
  expect(json(local).postCreateCommands).toEqual([]);
  expect(read(exclude)).toBe(before);
  expect(existsSync(join(linked, ".worktree.json"))).toBeFalse();
});

test("rejects dangling config symlinks", async () => {
  const missing = join(home, "missing");
  symlinkSync(missing, local);
  expect(await run([], { status: 2 })).toContain("regular config");
  expect(existsSync(missing)).toBeFalse();
});

test("conflicting ignore rules roll back both files during personal setup", async () => {
  const before = read(exclude);
  const ignore = join(repo, ".gitignore");
  writeFileSync(ignore, "!/.worktree.json\n");
  const output = await run([...allProjects(), personal, [bothPrompt, down + enter]], { status: 1 });
  expect(existsSync(join(home, ".config"))).toBeFalse();
  expect(output).toContain("prevent ignoring");
  expect(existsSync(opened)).toBeFalse();
  expect(output).not.toContain("Setup complete.");
  expect(existsSync(local)).toBeFalse();
  expect(read(exclude)).toBe(before);
  expect(read(ignore)).toBe("!/.worktree.json\n");
});

test("custom types and auto-open off", async () => {
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  const output = await run(
    [
      [editorPrompt, down + enter],
      ["Automatically open new worktrees in Zed?", down + enter],
      [typesPrompt, down.repeat(4) + " " + enter],
      [customTypesPrompt, "release, hotfi" + left + "\t" + right + "x" + enter],
      save,
    ],
    { global: true, noOpen: true },
  );
  expect(output).not.toContain(windowPrompt);
  expect(output).not.toContain("Fallback editor");
  expect(output).toContain("Add custom types…");
  expect(output).not.toContain("Save and open");
  expect(existsSync(opened)).toBeFalse();
  expect(output).toContain("hotfix, release, refactor");
  expect(json(config)).toEqual({
    editor: "zed",
    openInEditor: false,
    branchTypes: ["feature", "fix", "chore", "maintenance", "release", "hotfix"],
  });
});

test("custom types explain how to fix an empty entry and a trailing comma", async () => {
  env.EDITOR = `"${fakeEditor("zed")}"`;
  await run(
    [
      [editorPrompt, down + enter],
      ["Automatically open new worktrees", down + enter],
      [typesPrompt, down.repeat(4) + " " + enter],
      [customTypesPrompt, enter],
      ["Enter a branch type or press Tab", "docs," + enter],
      ["remove the extra comma", "test" + enter],
      save,
    ],
    { global: true, noOpen: true },
  );
  expect(json(config).branchTypes.slice(-2)).toEqual(["docs", "test"]);
});

for (const [name, key] of [
  ["Tab", "\t"],
  ["Right", right],
] as const) {
  test(`${name} fills the empty custom types field and leaves the suggestions editable`, async () => {
    env.EDITOR = `"${fakeEditor("zed")}"`;
    await run(
      [
        [editorPrompt, down + enter],
        ["Automatically open new worktrees in Zed?", down + enter],
        [typesPrompt, down.repeat(4) + " " + enter],
        ["Tab or →: insert suggestions • Enter: confirm", key],
        ["hotfix, release, refactor", ", docs" + enter],
        save,
      ],
      { global: true, noOpen: true },
    );
    expect(json(config).branchTypes).toEqual([
      "feature",
      "fix",
      "chore",
      "maintenance",
      "hotfix",
      "release",
      "refactor",
      "docs",
    ]);
  });
}

test("project setup can cancel after accepting custom type suggestions", async () => {
  env.EDITOR = `"${fakeEditor("zed")}"`;
  const before = read(exclude);
  await run(
    [
      projectOnly,
      [editorPrompt, down + enter],
      ["Automatically open new worktrees", down + enter],
      [typesPrompt, down.repeat(4) + " " + enter],
      [customTypesPrompt, right],
      ["hotfix, release, refactor", "\x1b"],
      [typesPrompt, "\x03"],
    ],
    { status: 130 },
  );
  expect(existsSync(local)).toBeFalse();
  expect(read(exclude)).toBe(before);
});

test("command defaults retain the displayed order without executing anything", async () => {
  writeFileSync(join(repo, ".nvmrc"), "22");
  writeFileSync(join(repo, "yarn.lock"), "");
  writeFileSync(join(repo, "package.json"), '{"scripts":{"setup":"touch UNEXPECTED"}}');
  await run([...standaloneProject(), commands, personal, save], { noOpen: true });
  expect(json(local).postCreateCommands).toEqual(["nvm use", "yarn install", "yarn run setup"]);
  expect(existsSync(join(repo, "UNEXPECTED"))).toBeFalse();
});

test("declared manager takes precedence over conflicting lockfiles", async () => {
  writeFileSync(join(repo, "package-lock.json"), "");
  writeFileSync(join(repo, "bun.lockb"), "");
  writeFileSync(join(repo, "package.json"), '{"packageManager":"bun@1.2.0"}');
  await run([...standaloneProject(), commands, personal, save], { noOpen: true });
  expect(json(local).postCreateCommands).toEqual(["bun install"]);
});

test("global setup explains misplaced project keys and invalid values without rewriting", async () => {
  writeGlobal({
    baseBranch: "main",
    worktreeDirectory: "../worktrees",
    ticketPrefix: "APP",
    postCreateCommands: [],
    fallbackEditor: "auto",
    editorWindow: "always",
    openInEditor: "yes",
  });
  const before = read(config);
  const output = await run([], { global: true, noOpen: true });
  for (const key of ["baseBranch", "worktreeDirectory", "ticketPrefix", "postCreateCommands"]) {
    expect(output).toContain(`"${key}" — Set this in .worktree.json for each project.`);
  }
  expect(output).toContain('"fallbackEditor" — Use "zed"');
  expect(output).toContain('"editorWindow" — Use "default", "existing", or "new".');
  expect(output).toContain('"openInEditor" — Use true or false.');
  expect(read(config)).toBe(before);
});

test("project setup flags obsolete keys and explains invalid project values", async () => {
  writeFileSync(
    local,
    JSON.stringify({
      base: "main",
      directory: "../old",
      postCreate: [],
      baseBranch: "not a branch",
      worktreeDirectory: "",
      ticketPrefix: 123,
      postCreateCommands: "npm ci",
      branchTypes: [],
    }),
  );
  const before = read(local);
  const output = await run([], { noOpen: true });
  for (const key of ["base", "directory", "postCreate"]) {
    expect(output).toContain(`"${key}" — Unknown setting.`);
  }
  expect(output).toContain(
    "baseBranch, worktreeDirectory, ticketPrefix, noTicketLabel, postCreateCommands",
  );
  expect(output).toContain('"baseBranch" — Enter a branch name');
  expect(output).toContain('"worktreeDirectory" — Enter a directory path');
  expect(output).toContain('"ticketPrefix" — Enter a prefix');
  expect(output).toContain('"postCreateCommands" — Use an array of commands');
  expect(output).toContain('"branchTypes" — Provide at least one branch type');
  expect(read(local)).toBe(before);
});

test("uses valid global settings alongside invalid fields and never copies implicit overrides", async () => {
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  writeFileSync(
    config,
    '{"branchTypes":["bugfix"],"editor":"custom shell command","openInEditor":false}',
  );
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  const output = await run([inherit, [editorPrompt, down + enter], ...details(), personal, save], {
    noOpen: true,
  });
  expect(output).toContain("Invalid settings");
  expect(output).toContain('"editor" — Use "auto"');
  expect(output).toMatch(/Branch types +bugfix/);
  expect(output).toMatch(/Open automatically +No/);
  expect(output).not.toContain(windowPrompt);
  expect(json(local)).toEqual({
    editor: "zed",
    baseBranch: "main",
    worktreeDirectory: "../{repo}-worktrees",
    postCreateCommands: [],
  });
});

test("project setup overrides automatic opening without copying inherited preferences", async () => {
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  env.EDITOR = `"${fakeEditor("zed", "--new --existing")}"`;
  const original =
    '{"editor":"zed","openInEditor":true,"editorWindow":"existing","branchTypes":["hotfix"]}';
  writeFileSync(config, original);
  const output = await run(
    [
      override,
      [customizePrompt, down + " " + enter],
      ["Automatically open new worktrees", down + enter],
      ...details(),
      personal,
      save,
    ],
    { noOpen: true },
  );
  expect(output).not.toContain("Invalid settings");
  expect(output).toMatch(/Editor window +Existing window/);
  expect(output).toMatch(/Branch types +hotfix/);
  expect(json(local)).toEqual({
    baseBranch: "main",
    worktreeDirectory: "../{repo}-worktrees",
    openInEditor: false,
    postCreateCommands: [],
  });
  expect(read(config)).toBe(original);
});

test("global setup in a project ignores project environment and runtime configuration", async () => {
  writeFileSync(join(repo, ".env"), 'VISUAL="false"\n');
  writeFileSync(join(repo, "bunfig.toml"), 'preload = ["./unexpected.ts"]\n');
  writeFileSync(join(repo, "unexpected.ts"), 'throw new Error("project preload ran");');
  mkdirSync(join(home, ".config/worktree"), { recursive: true });
  writeFileSync(config, "{}\n");
  await run([], { global: true });
  expect(read(opened)).toBe(config);
});

test("order follows the displayed list when a command is toggled off and back on", async () => {
  writeFileSync(join(repo, ".nvmrc"), "22");
  writeFileSync(join(repo, "pnpm-lock.yaml"), "");
  await run([...standaloneProject(), [commands[0], "  " + enter], personal, save], {
    noOpen: true,
  });
  expect(json(local).postCreateCommands).toEqual(["nvm use", "pnpm install"]);
});

test("uses editor default when both window flags are available", async () => {
  env.EDITOR = `"${fakeEditor("cursor", "--new-window --reuse-window")}"`;
  const output = await run(
    [
      [editorPrompt, enter],
      fallback,
      ["Automatically open new worktrees", enter],
      [windowPrompt, enter],
      [typesPrompt, enter],
      save,
    ],
    { global: true, noOpen: true },
  );
  expect(output).toContain("Auto-detect (Cursor)");
  expect(json(config).editorWindow).toBe("default");
});

test("skips the window prompt when only one flag is available", async () => {
  env.EDITOR = `"${fakeEditor("windsurf", "--new-window")}"`;
  const output = await run(
    [
      [editorPrompt, enter],
      fallback,
      ["Automatically open new worktrees", enter],
      [typesPrompt, enter],
      save,
    ],
    { global: true, noOpen: true },
  );
  expect(output).not.toContain(windowPrompt);
  expect(json(config)).not.toHaveProperty("editorWindow");
});

test("an unsupported editor hides window controls in project overrides", async () => {
  env.EDITOR = `"${fakeEditor("webstorm")}"`;
  writeGlobal({ editor: "webstorm", openInEditor: true, branchTypes: ["fix"] });
  const output = await run([override, [customizePrompt, enter], ...details(), personal, save], {
    noOpen: true,
  });
  expect(output).toMatch(/Preferred editor +WebStorm/);
  expect(output).not.toContain("Editor window");
  expect(json(local)).not.toHaveProperty("editorWindow");
});

test("project can reset an inherited new window preference to editor default", async () => {
  env.EDITOR = `"${fakeEditor("code", "--new-window --reuse-window")}"`;
  writeGlobal({
    editor: "auto",
    fallbackEditor: "code",
    openInEditor: true,
    editorWindow: "new",
    branchTypes: ["fix"],
  });
  const output = await run(
    [
      override,
      [customizePrompt, down.repeat(3) + " " + enter],
      [windowPrompt, down + enter],
      ...details(),
      personal,
      save,
    ],
    { noOpen: true },
  );
  expect(output).toMatch(/Editor window +New window/);
  expect(json(local).editorWindow).toBe("default");
  expect(json(config).editorWindow).toBe("new");
});

test("a missing configured executable is skipped in favor of a usable editor", async () => {
  env.VISUAL = `"${join(home, "missing", "windsurf")}"`;
  env.EDITOR = `"${fakeEditor("zed", "--existing --new")}"`;
  const output = await run(
    [
      [editorPrompt, enter],
      fallback,
      ["Automatically open new worktrees", enter],
      [windowPrompt, down + enter],
      [typesPrompt, enter],
      save,
    ],
    { global: true, noOpen: true },
  );
  expect(output).toContain("Auto-detect (Zed)");
  expect(json(config).editorWindow).toBe("existing");
});

test.skipIf(process.platform !== "darwin")(
  "discovers an app in the user's Applications folder without a PATH entry",
  async () => {
    mkdirSync(join(home, "Applications/WebStorm.app/Contents/MacOS"), { recursive: true });
    const output = await run([[editorPrompt, "\x1b"]], { global: true, status: 130 });
    expect(output).toContain("WebStorm");
  },
);

test.skipIf(process.platform !== "darwin")(
  "standalone terminals use the fallback and IDE terminals take priority",
  async () => {
    mkdirSync(join(home, "Applications/Zed.app/Contents/MacOS"), { recursive: true });
    writeGlobal({
      editor: "auto",
      fallbackEditor: "zed",
      openInEditor: false,
      branchTypes: ["fix"],
    });
    env.__CFBundleIdentifier = "com.apple.Terminal";
    const standalone = await run([inherit, ...details(), personal, [savePrompt, down + enter]], {
      noOpen: true,
      status: 1,
    });
    expect(standalone).toMatch(/Preferred editor +Auto-detect \(Zed\)/);
    env.__CFBundleIdentifier = "com.microsoft.VSCode";
    const integrated = await run([inherit, ...details(), personal, save], { noOpen: true });
    expect(integrated).toMatch(/Preferred editor +Auto-detect \(VS Code\)/);
    expect(integrated).toMatch(/Fallback editor +Zed/);
    expect(json(local)).not.toHaveProperty("fallbackEditor");
  },
);

test("project setup can inherit the global fallback without duplicating it", async () => {
  env.EDITOR = `"${fakeEditor("zed", "--existing --new")}"`;
  writeGlobal({ editor: "auto", fallbackEditor: "zed", openInEditor: false, branchTypes: ["fix"] });
  const output = await run(
    [override, [customizePrompt, down + " " + enter], fallback, ...details(), personal, save],
    { noOpen: true },
  );
  if (output.includes(fallback[0])) expect(output).toContain("Use global preference (Zed)");
  expect(json(local)).not.toHaveProperty("editor");
  expect(json(local)).not.toHaveProperty("fallbackEditor");
});

test("setup validates the directory and ticketless label before saving", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
  await run(
    [
      inherit,
      [directoryPrompt, ".git/trees" + enter],
      ["outside Git's metadata", "\x15~/trees" + enter],
      ["Ticket prefix", "ACME" + enter],
      [labelPrompt, "acme" + enter],
      ["different from ticketPrefix", "\x15NONE" + enter],
      personal,
      save,
    ],
    { noOpen: true },
  );
  expect(json(local)).toMatchObject({
    worktreeDirectory: "~/trees",
    ticketPrefix: "ACME",
    noTicketLabel: "NONE",
  });
  expect(existsSync(join(home, "trees"))).toBeFalse();
});

test("detached setup saves only a named branch and leaves the base unset if none exist", async () => {
  writeGlobal({ editor: "zed", openInEditor: false, branchTypes: ["fix"] });
  git("switch", "--detach", "-q");
  await run([inherit, ["Select a base branch", enter], ...details(), personal, save], {
    noOpen: true,
  });
  expect(json(local).baseBranch).toBe("main");
  unlinkSync(local);
  git("branch", "-D", "main");
  const output = await run([inherit, ...details(), personal, save], { noOpen: true });
  expect(output).toContain("No named branch is available");
  expect(json(local)).not.toHaveProperty("baseBranch");
});

test("no-color setup shows checkbox focus and Escape edits the previous preference", async () => {
  env.NO_COLOR = "1";
  env.EDITOR = '"' + fakeEditor("zed") + '"';
  const text = await run(
    [
      [editorPrompt, down + enter],
      ["Automatically open new worktrees", down + enter],
      ["› ◼ feature", down],
      ["› ◼ fix", "\x1b"],
      ["Automatically open new worktrees", enter],
      [typesPrompt, enter],
      [savePrompt, "\x1b"],
      [typesPrompt, enter],
      save,
    ],
    { global: true },
  );
  expect(text).toContain("Setup complete.");
  expect(json(config).openInEditor).toBeFalse();
});
