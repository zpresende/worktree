import { describe, expect, test } from "bun:test";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { defaults, globalConfig, projectConfig } from "../src/config/schema";
import { git, home, read, repo, run, setupCheckout, trees } from "./checkout";

const root = resolve(import.meta.dir, "..");
const files = [
  "README.md",
  "CHANGELOG.md",
  ...new Bun.Glob("docs/**/*.md").scanSync({ cwd: root }),
];
const pages = files.map((file) => ({ file, body: read(join(root, file)) }));

test("local documentation links point to existing files and headings", () => {
  for (const { file, body } of pages) {
    expect(body.match(/^`{3}/gm)?.length ?? 0, file).toBeEven();
    for (const [, href] of body.matchAll(/\]\(([^)]+)\)/g)) {
      if (/^(https?:|mailto:)/.test(href!)) continue;
      const [path, fragment] = href!.split("#");
      const target = path ? resolve(root, dirname(file), path) : join(root, file);
      const context = file + " → " + href;
      expect(existsSync(target), context).toBe(true);
      if (!fragment) continue;
      const headings = [...read(target).matchAll(/^#+ (.+)$/gm)].map(([, heading]) =>
        heading!
          .toLowerCase()
          .replace(/[^\p{L}\p{N}_ -]/gu, "")
          .replaceAll(" ", "-"),
      );
      expect(headings, context).toContain(fragment);
    }
  }
});

test("configuration reference covers all keys and examples match the schema", () => {
  const reference = read(join(root, "docs/configuration.md"));
  const keys = [...reference.matchAll(/^\| +`(\w+)` +\|/gm)].map((row) => row[1]);
  expect(keys.sort()).toEqual(Object.keys(projectConfig.shape).sort());
  const json = /^`{3}json\n([\s\S]*?)^`{3}$/gm;
  const examples = [...reference.matchAll(json)];
  expect(examples.length).toBeGreaterThanOrEqual(2);
  expect(globalConfig.parse(JSON.parse(examples[0]![1]!))).toEqual(defaults);
  for (const { file, body } of pages) {
    for (const [, sample] of body.matchAll(json)) {
      const result = projectConfig.safeParse(JSON.parse(sample!));
      expect(result.success, file + " " + result.error?.message).toBe(true);
    }
  }
});

function options(help: string) {
  const flags = new Set<string>();
  for (const [, short, long] of help.matchAll(/^  (?:(-\w), )?(--[\w-]+)/gm)) {
    if (short) flags.add(short);
    flags.add(long!);
  }
  return flags;
}

// Read examples as text. Never execute commands copied out of Markdown.
function commandExamples(file: string, body: string) {
  const examples = [...body.matchAll(/^```sh\n([\s\S]*?)^```$/gm)].flatMap((match) =>
    match[1]!.split("\n"),
  );
  // Technical plans and release history also mention future and retired options.
  if (file.includes("specifications/") || ["docs/roadmap.md", "CHANGELOG.md"].includes(file))
    return examples;
  for (const [, snippet] of body.matchAll(/`(worktree [^`\n]+)`/g)) examples.push(snippet!);
  return examples;
}

describe("documented CLI", () => {
  setupCheckout();

  test("guides cover every command and examples use supported options", () => {
    const help = run(["--help"]).stdout;
    const commands = new Map([["", options(help)]]);
    const readme = read(join(root, "README.md"));
    for (const [, name, alias] of help.matchAll(/^  ([a-z][\w-]*)(?:\|(\w+))? /gm)) {
      if (name === "help") continue;
      expect(readme).toContain("](docs/commands/" + name + ".md)");
      const flags = options(run([name!, "--help"]).stdout);
      commands.set(name!, flags);
      if (alias) commands.set(alias, flags);
    }
    expect(commands.has("new")).toBe(true);

    for (const { file, body } of pages) {
      for (const line of commandExamples(file, body)) {
        const invocation = line.match(/^(?:\w+=\$\()?(?:worktree|"\$cli") (.+)/);
        if (!invocation) continue;
        const args = invocation[1]!.replace(/"[^"]*"| #.*$|[)&|].*$/g, "").split(/\s+/);
        const name = args[0]!.startsWith("-") ? "" : args.shift()!;
        const flags = commands.get(name);
        const context = file + " → " + line;
        expect(flags, context).toBeDefined();
        for (const arg of args) {
          const option = arg.match(/^(--?[\w-]+)/)?.[1];
          if (!option) continue;
          const parts = option.startsWith("--")
            ? [option]
            : option
                .slice(1)
                .split("")
                .map((letter) => "-" + letter);
          for (const flag of parts) expect(flags!.has(flag), context + " " + flag).toBe(true);
        }
      }
    }
  });

  test("quick start keeps the original checkout and previews cleanup safely", () => {
    const branch = "feature/add-search";
    const path = join(trees, branch);
    writeFileSync(join(repo, "draft"), "unfinished");
    run(["new", "feature", "Add search", "--dry-run"]);
    expect(existsSync(path)).toBe(false);
    run(["new", "feature", "Add search"]);
    expect(read(join(home, "opened"))).toBe(path);
    run(["open", branch]);
    expect(run(["open", branch, "--print-path"]).stdout).toBe(path + "\n");
    run(["remove", branch, "--dry-run"]);
    expect(existsSync(path)).toBe(true);
    run(["remove", branch, "--keep-branch", "--yes"]);
    expect(existsSync(path)).toBe(false);
    expect(git("branch", "--show-current")).toBe("main");
    expect(read(join(repo, "draft"))).toBe("unfinished");
    expect(git("rev-parse", branch)).toBe(git("rev-parse", "HEAD"));
  });
});
