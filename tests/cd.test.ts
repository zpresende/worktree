import { expect, test } from "bun:test";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  cli,
  config,
  down,
  enter,
  env,
  git,
  home,
  publish,
  remote,
  repo,
  run,
  setupCheckout,
  terminal,
  trees,
  url,
} from "./checkout";

setupCheckout();

function link(branch = "feature/ACME-123-search", path = join(home, branch)) {
  git("worktree", "add", "-qb", branch, path);
  return path;
}

const bash = "/bin/bash";
const zsh = Bun.which("zsh");
function script(shell: string, body: string) {
  const name = shell === bash ? "bash" : "zsh";
  return [
    ...(name === "bash" ? ["--noprofile", "--norc"] : ["-f"]),
    "-c",
    'set -eu\ninit=$("$1" shell-init "$2")\neval "$init"\ntypeset -f worktree >/dev/null\n' + body,
    "test",
    cli,
    name,
  ];
}
function session(body: string, status = 0, shell = bash) {
  const result = Bun.spawnSync([shell, ...script(shell, body)], {
    cwd: repo,
    env,
    stdin: "ignore",
    timeout: 25000,
  });
  const stdout = result.stdout.toString(),
    stderr = result.stderr.toString();
  expect(result.exitCode, stdout + stderr).toBe(status);
  return { stdout, stderr };
}

test("initialization outside Git, setup hints and direct invocation", () => {
  env.SHELL = "/bin/zsh";
  // The parent here is Bun, so a supported login shell alone is inconclusive.
  const hints = run(["shell-init"], 0, home).stdout;
  expect(hints).toContain("~/.zshrc");
  expect(hints).toContain("~/.bashrc");
  env.SHELL = "/bin/fish";
  expect(run(["shell-init"], 0, home).stdout).toContain("~/.bashrc");
  for (const args of [["fish"], ["bash", "extra"]])
    expect(run(["shell-init", ...args], 2, home).stdout).toBe("");
  const settings = join(home, ".config/worktree");
  mkdirSync(settings, { recursive: true });
  writeFileSync(join(settings, "config.json"), "{}");
  expect(run(["setup", "--global", "--no-open"], 0, home).stdout).toContain("shell-init");
  expect(session("worktree shell-init").stdout).not.toContain("~/.zshrc");
  expect(session("worktree setup --global --no-open").stdout).not.toContain("shell-init");
  const direct = run(["cd", "--main"], 1);
  expect(direct.stdout).toBe("");
  expect(direct.stderr).toContain("shell-init bash");
  expect(direct.stderr).toContain("cd -- '" + repo.replaceAll("'", "'\\''") + "'");
  expect(run(["cd", "-", "--print-path"], 1).stderr).toContain("Shell integration");
  expect(run(["cd", ".", "--print-path"], 1, home).stderr).toContain("Git checkout");
});

for (const shell of [bash, ...(zsh ? [zsh] : [])]) {
  const name = shell === bash ? "bash" : "zsh";
  test(name + " instructions follow the invoking shell when the login shell differs", () => {
    const other = name === "bash" ? "zsh" : "bash";
    env.SHELL = "/bin/" + other;
    const result = Bun.spawnSync(
      [shell, "-fc", '"$1" shell-init && ("$1" cd . || test $? = 1); exit $?', "test", cli],
      { cwd: repo, env },
    );
    expect(result.exitCode).toBe(0);
    for (const output of [result.stdout, result.stderr]) {
      expect(output.toString()).toContain("~/." + name + "rc");
      expect(output.toString()).not.toContain("~/." + other + "rc");
    }
  });

  test(name + " keeps history private under allexport without changing shell options", () => {
    link("other");
    const result = session(
      [
        "set -a",
        "worktree cd other",
        "case $- in *a*) ;; *) exit 11 ;; esac",
        "if printenv _worktree_history >/dev/null; then exit 12; fi",
        'eval "$init"',
        "worktree cd - --print-path",
        `"${shell}" -fc 'eval "$1"; typeset -f worktree >/dev/null && worktree cd - --print-path' child "$init" || echo "child status $?"`,
        "worktree cd -",
        "pwd",
      ].join("\n"),
      0,
      shell,
    );
    expect(result.stdout).toBe(repo + "\nchild status 1\n" + repo + "\n");
    expect(result.stderr).toContain("No previous worktree in this terminal session.");
  });
}

test("branch, ticket, main, detached, ambiguous and invalid selectors", () => {
  git("branch", "-m", "trunk");
  const branch = link("main"),
    search = link(),
    numeric = link("123");
  link("fix/ACME-1234-filter");
  const noTicket = link("chore/NO-ID-sample");
  config({ ticketPrefix: "ACME", noTicketLabel: "NO-ID" });
  for (const [input, dir] of [
    ["--main", repo],
    ["main", branch],
    ["123", search],
    ["acme-123", search],
    ["refs/heads/123", numeric],
    ["no-jira", noTicket],
  ] as const) {
    expect(run(["cd", "--print-path", input]).stdout).toBe(dir + "\n");
  }
  git("switch", "--detach");
  expect(run(["cd", "--main", "--print-path"], 0, search).stdout).toBe(repo + "\n");
  link("fix/ACME-123-more");
  expect(run(["cd", "123", "--print-path"], 1).stderr).toContain("refs/heads/fix/ACME-123-more");
  for (const args of [
    [],
    ["--print-path"],
    [".", "main"],
    ["main", "--main"],
    ["--main", "--pr", "3"],
    ["-p", "0"],
    ["https://github.com/x/y/issues/3"],
    ["--yes"],
    ["--multiple"],
  ]) {
    expect(run(["cd", ...args], 2).stdout).toBe("");
  }
  git("branch", "unlinked");
  expect(run(["cd", "unlinked"], 1).stderr).toContain("worktree add");
  expect(run(["cd", "--pr", "456", "--print-path"], 1).stdout).toBe("");
});

test("unrelated broken settings permit independent selectors and path output stays clean", () => {
  const path = link();
  writeFileSync(join(repo, ".worktree.json"), "{");
  const result = run(["cd", "ACME-123", "-nv", "--print-path"]);
  expect(result.stdout).toBe(path + "\n");
  expect(result.stderr).toContain("Ticket shortcuts");
  expect(result.stderr).toContain("Revision");
  expect(run(["cd", "123", "-n"], 2).stderr).toContain("full ref");
  expect(run(["cd", "feature/ACME-123-search", "-n"]).stdout).toContain("~/feature/");
  expect(run(["cd", ".", "--print-path"]).stdout).toBe(repo + "\n");
});

for (const shell of [bash, ...(zsh ? [zsh] : [])]) {
  test(shell + " changes directory literally, delegates and keeps session history", () => {
    const path = link("other", join(home, "Málaga $HOME $(touch BAD) ' * [x]:end"));
    mkdirSync(join(repo, "nested"));
    mkdirSync(join(path, "src"));
    const result = session(
      [
        "worktree --version",
        "cd nested",
        "worktree cd other -v",
        "pwd",
        "cd src",
        "worktree cd .",
        "pwd",
        "worktree cd .",
        'eval "$init"',
        "worktree cd - --print-path",
        "worktree cd --main -n >/dev/null",
        "pwd",
        "worktree cd -",
        "pwd",
        "worktree cd .",
        "pwd",
        "worktree cd -",
        "pwd",
        "worktree open - --print-path",
      ].join("\n"),
      0,
      shell,
    );
    expect(result.stdout).toBe(
      [
        run(["--version"]).stdout.trim(),
        path,
        path,
        join(repo, "nested"),
        path,
        join(repo, "nested"),
        repo,
        path,
        repo,
        "",
      ].join("\n"),
    );
    expect(result.stderr).toContain("Directory changed.");
    expect(existsSync(join(repo, "BAD"))).toBeFalse();
    expect(session("worktree cd -", 1, shell).stderr).toContain(
      "No previous worktree in this terminal session.",
    );
    expect(session("worktree cd --help", 0, shell).stdout).toBe(run(["cd", "--help"]).stdout);
    expect(session("worktree cd --bad", 2, shell).stdout).toBe("");
  });
  test(
    shell + " keeps the interactive picker attached and previews the selected path",
    async () => {
      const path = link("feature/search");
      link("fix/old");
      const result = await terminal(
        script(shell, "worktree cd && pwd"),
        [
          ["Esc to cancel", "xyzxyz"],
          ["No matching worktrees", "\x15search"],
          ["~/feature/search", enter],
        ],
        0,
        shell,
      );
      expect(result).toContain("Change directory");
      expect(result).toContain(path);
      await terminal(script(shell, "worktree cd"), [["Esc to cancel", "\x1b"]], 130, shell);
    },
  );
}

test("deleted subdirectories fall back to the root and redirected ones are blocked", () => {
  link("other");
  mkdirSync(join(repo, "nested"));
  env.ORIGINAL = repo;
  const result = session(
    'cd nested\nworktree cd other\nrmdir "$ORIGINAL/nested"\nworktree cd - --print-path\nln -s "$HOME" "$ORIGINAL/nested"\nworktree cd -',
    1,
  );
  expect(result.stdout).toBe(repo + "\n");
});

test("a replacement at the same path cannot inherit the last visit", () => {
  const dir = link("other");
  env.OTHER = dir;
  const result = session(
    'worktree cd other\nworktree cd --main\ngit worktree remove "$OTHER"\ngit worktree add -q "$OTHER" other\nworktree cd -',
    1,
  );
  expect(result.stderr).toContain("no longer available");
});

test("a failed shared history write leaves the terminal's return trip available", () => {
  link("other");
  writeFileSync(join(home, ".local"), "busy");
  const result = session("worktree cd other\nworktree cd -\npwd");
  expect(result.stdout).toBe(repo + "\n");
  expect(result.stderr).toContain("Could not access local worktree history");
});

test.skipIf(!zsh)("redirecting directory hooks cause rollback without recording a visit", () => {
  link("other");
  const result = session(
    'chpwd() { if [[ $PWD == */other ]]; then builtin cd -- "$HOME"; fi; }\nworktree cd other || pwd',
    0,
    zsh!,
  );
  expect(result.stdout).toBe(repo + "\n");
  expect(result.stderr).toContain("Could not enter");
  expect(existsSync(join(home, ".local/state/worktree"))).toBeFalse();
});

test("fork reviews require fresh approval through branch, URL, picker and session history", async () => {
  remote();
  env.META = JSON.stringify({ headRefOid: publish(), isCrossRepository: true });
  run(["add", url, "--no-open"]);
  rmSync(join(home, "ssh"));
  const path = join(trees, "pr/456");
  expect(run(["cd", url, "--print-path"]).stdout).toBe(path + "\n");
  expect(run(["cd", "-p", "456", "-n"]).stdout).toContain("Required");
  expect(session("worktree cd pr/456", 1).stderr).toContain("Confirmation required");
  const question = "◆  Navigate to PR #456?";
  await terminal(
    script(bash, "worktree cd"),
    [
      ["Esc to cancel", enter],
      [question, enter],
    ],
    1,
    bash,
  );
  const output = await terminal(
    script(bash, "worktree cd -p 456\npwd\nworktree cd --main\nworktree cd - || pwd"),
    [
      [question, down + enter],
      [question, enter],
    ],
    0,
    bash,
  );
  expect(output).toContain(path);
  expect(output.trim()).toEndWith(repo);
});

test("detaching a fork review preserves approval on return, even after a local commit", async () => {
  remote();
  env.META = JSON.stringify({ headRefOid: publish(), isCrossRepository: true });
  run(["add", url, "--no-open"]);
  const path = join(trees, "pr/456");
  env.REVIEW = path;
  const result = session(
    [
      'cd "$REVIEW"',
      "worktree cd --main",
      'git -C "$REVIEW" switch -q --detach',
      "worktree cd - -n",
      "worktree cd - --print-path",
      "worktree cd - || pwd",
      'git -C "$REVIEW" commit -qm local --allow-empty',
      "worktree cd - || pwd",
    ].join("\n"),
  );
  expect(result.stdout).toContain("Approval    Required");
  expect(result.stdout).toEndWith([path, repo, repo, ""].join("\n"));
  expect(result.stderr).toContain("external repository");
  expect(result.stderr).toContain("cannot be verified");
  expect(run(["open", "."], 1, path).stderr).toContain("Confirmation required");
  await terminal(
    script(bash, "worktree cd"),
    [
      ["Esc to cancel", enter],
      ["Navigate to PR #456?", enter],
    ],
    1,
    bash,
  );
});

test("a detached review retains verified origin only for its own registration", () => {
  remote();
  const head = publish();
  env.META = JSON.stringify({
    headRefOid: head,
    isCrossRepository: false,
    headRepositoryOwner: { login: "acme" },
    headRepository: { name: "shop" },
  });
  run(["add", url, "--no-open"]);
  const path = join(trees, "pr/456");
  git("-C", path, "branch", "-m", "renamed");
  git("-C", path, "switch", "-q", "--detach");
  const other = join(home, "other");
  git("worktree", "add", "-q", "--detach", other, head);
  expect(run(["cd", ".", "-n"], 0, other).stdout).not.toContain("Review");
  expect(run(["cd", ".", "-n"], 0, path).stdout).toContain("Approval    Not required");
  git("config", "--unset", "branch.renamed.worktreePrCheckout");
  expect(run(["cd", ".", "-n"], 0, path).stdout).toContain("Approval    Required");
});

test("older detached fork reviews at the recorded revision still require confirmation", () => {
  remote();
  env.META = JSON.stringify({ headRefOid: publish(), isCrossRepository: true });
  run(["add", url, "--no-open"]);
  const path = join(trees, "pr/456");
  git("config", "--unset", "branch.pr/456.worktreePrCheckout");
  git("-C", path, "switch", "-q", "--detach");
  expect(run(["cd", ".", "-n"], 0, path).stdout).toContain("Approval    Required");
  expect(run(["cd", "."], 1, path).stderr).toContain("Confirmation required");
});

test("each repository keeps its own previous checkout in the same shell", () => {
  const first = link("other");
  const second = join(home, "second");
  git("init", "-qb", "main", second);
  git("-C", second, "commit", "--allow-empty", "-qm", "start");
  git("-C", second, "worktree", "add", "-qb", "other", join(home, "second-linked"));
  env.FIRST = first;
  const result = session(
    'worktree cd other\ncd "$HOME/second"\nworktree cd other\nworktree cd -\npwd\ncd "$FIRST"\nworktree cd -\npwd',
  );
  expect(result.stdout).toBe(second + "\n" + repo + "\n");
});

test("narrow picker shortens only the display, and disabled rows cannot be selected", async () => {
  const path = link(
    "a",
    join(home, "a-very-long-directory-component-that-does-not-fit-on-screen", "chosen"),
  );
  rmSync(link("missing"), { recursive: true });
  const result = await terminal(
    script(bash, "worktree cd && pwd"),
    [["/chosen", enter]],
    0,
    bash,
    44,
  );
  expect(result).toContain("Missing");
  expect(result).toContain("…");
  expect(result.trim()).toEndWith(path);
});

test("a single checkout can be selected and a no-op never runs directory hooks", async () => {
  const result = await terminal(script(bash, "worktree cd"), [["Esc to cancel", enter]], 0, bash);
  expect(result).toContain("Main · Current");
  if (zsh) expect(session("chpwd() { echo hook; }\nworktree cd .", 0, zsh).stdout).toBe("");
  expect(existsSync(join(home, ".local/state/worktree"))).toBeFalse();
});

test("control characters fail closed without printing a usable path", () => {
  link("bad", join(home, "invalid\nname"));
  const result = run(["cd", "bad", "--print-path"], 1);
  expect(result.stdout).toBe("");
  expect(result.stderr).toContain("invalid\\nname");
  expect(result.stderr).not.toContain("invalid\nname");
});

test("the shell rejects empty, relative, multiline and malformed destinations before entry", () => {
  // Exercise the emitted function with a disposable stand-in for its private response channel.
  const stub = join(home, "responder");
  writeFileSync(stub, '#!/bin/sh\nprintf %s "$RESPONSE" >&3\n', { mode: 0o755 });
  for (const shell of [bash, ...(zsh ? [zsh] : [])]) {
    const name = shell === bash ? "bash" : "zsh";
    const source = run(["shell-init", name]).stdout.replace(
      /local _wt_cli=.* _wt_shell=/,
      'local _wt_cli="$HOME/responder" _wt_shell=',
    );
    const token = "a".repeat(128) + "0";
    for (const response of [
      "",
      home,
      token + ":..:end",
      token + ":" + home + "\n/other:end",
      token + ":" + home + ":end:extra",
      "bad:" + home + ":end",
    ]) {
      const result = Bun.spawnSync(
        [shell, "-fc", source + "\nif worktree cd .; then exit 99; fi\npwd"],
        { cwd: repo, env: { ...env, RESPONSE: response } },
      );
      expect(result.exitCode).toBe(0);
      expect(result.stderr.toString()).toContain("Invalid Worktree destination");
      expect(result.stdout.toString()).toBe(repo + "\n");
    }
  }
});

test.skipIf(!zsh)(
  "a checkout changing revisions during entry rolls back and preserves the last visit",
  () => {
    const first = link("other");
    link("changed");
    const result = session(
      [
        "worktree cd other",
        "chpwd() { if [[ $PWD == */changed ]]; then git commit --allow-empty -qm updated; fi; }",
        "worktree cd changed || pwd",
        "worktree cd - --print-path",
      ].join("\n"),
      0,
      zsh!,
    );
    expect(result.stdout).toBe(first + "\n" + repo + "\n");
    expect(result.stderr).toContain("destination changed");
  },
);
