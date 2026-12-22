import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { git } from "../utils/git";
import { visible } from "../new/output";

export type Change = { path: string; from?: string; staged: string; working: string };
export type Selection = { paths: Set<string>; expand: boolean };

// A temporary index isolates Git writes, but both status and staging can run
// external filters. Override each effective driver only in preview subprocesses.
function previewFilters(root: string) {
  const keys = git(
    root,
    [
      "config",
      "--null",
      "--name-only",
      "--get-regexp",
      "^filter\\..*\\.(clean|smudge|process|required)$",
    ],
    true,
  );
  const drivers = new Set(
    keys
      .split("\0")
      .filter(Boolean)
      .map((key) => key.slice(7, key.lastIndexOf("."))),
  );
  const args: string[] = [];
  for (const name of drivers) {
    if (name.includes("=") || name.includes("\ufffd"))
      throw new Error("Cannot safely disable a Git filter for this preview.");
    for (const setting of ["clean=", "process=", "smudge=", "required=false"])
      args.push("-c", `filter.${name}.${setting}`);
  }
  return { args, drivers };
}

export function status(root: string, overrides: string[] = []) {
  const records = git(root, [
    ...overrides,
    "-c",
    "core.fsmonitor=false",
    "-c",
    "core.hooksPath=/dev/null",
    "status",
    "--porcelain=v1",
    "-z",
    "-uall",
    "--find-renames",
    "--ignore-submodules=dirty",
  ]);
  if (records.includes("\ufffd"))
    throw new Error("Cannot safely represent a filename. Inspect git status.");
  const parts = records.split("\0");
  const byPath = new Map<string, Change>();
  for (let i = 0; i < parts.length - 1; i++) {
    const item = parts[i]!,
      path = item.slice(3);
    const staged = item[0] === "?" ? "" : item[0]!.trim(),
      working = item[1]!.trim();
    if (item.startsWith("??") && byPath.has(path)) {
      byPath.get(path)!.working = "?";
      continue;
    }
    const from = staged === "R" || staged === "C" ? parts[++i] : undefined;
    byPath.set(path, { staged, working, path, from });
  }
  return [...byPath.values()];
}

export function remaining(files: Change[]) {
  return [
    [files.filter((f) => f.staged).length, "staged change"],
    [files.filter((f) => f.working && f.working !== "?").length, "unstaged change"],
    [files.filter((f) => f.working === "?").length, "untracked file"],
  ]
    .filter(([n]) => n)
    .map(([n, label]) => n + " " + label + (n === 1 ? "" : "s"))
    .join(" · ");
}

export function fileLabel(file: Change) {
  return (file.from ? visible(file.from) + " → " : "") + visible(file.path);
}

function bytes(path: string) {
  return existsSync(path) ? readFileSync(path) : Buffer.alloc(0);
}

export class Snapshot {
  readonly index: string;
  readonly original: Buffer;
  private readonly timestamp: number;
  readonly dir: string;
  readonly temporary: string;
  readonly objects: string;
  readonly files: Change[];
  private real = false;
  private excluded: string[] = [];
  private originalTree = "";
  private reviewedTree = "";
  private readonly overrides: string[];

  constructor(
    readonly root: string,
    dryRun = false,
  ) {
    const filters = dryRun ? previewFilters(root) : undefined;
    this.overrides = filters?.args ?? [];
    const path = (name: string) =>
      git(root, ["rev-parse", "--path-format=absolute", "--git-path", name]);
    this.index = path("index");
    this.original = bytes(this.index);
    this.timestamp = this.original.length ? Math.floor(statSync(this.index).mtimeMs / 1000) : 1;
    this.files = status(root, this.overrides);
    const objects = path("objects");
    this.dir = mkdtempSync(join(tmpdir(), "worktree-commit-"));
    this.temporary = join(this.dir, "index");
    this.objects = join(this.dir, "objects");
    try {
      mkdirSync(join(this.objects, "info"), { recursive: true });
      // Preview objects live outside the repository, including blobs for new files.
      writeFileSync(join(this.objects, "info", "alternates"), JSON.stringify(objects) + "\n");
      if (filters?.drivers.size && this.files.length) {
        const attrs = this.run(
          ["check-attr", "-z", "--stdin", "filter"],
          this.files.map((f) => f.path),
        );
        if (attrs.split("\0").some((v, i) => i % 3 === 2 && filters.drivers.has(v)))
          console.error(
            "▲  Git filters are disabled for this preview. Filtered files may differ in the actual commit.",
          );
      }
    } catch (e) {
      this.close();
      throw e;
    }
  }

  close() {
    rmSync(this.dir, { recursive: true, force: true });
  }

  private run(args: string[], paths?: string[], pager = false) {
    const command = [
      "--literal-pathspecs",
      ...this.overrides,
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "core.splitIndex=false",
      ...args,
    ];
    if (paths && !args.includes("--stdin"))
      command.push("--pathspec-from-file=-", "--pathspec-file-nul");
    const result = spawnSync("git", command, {
      cwd: this.root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      input: paths ? paths.join("\0") + "\0" : undefined,
      stdio: pager ? "inherit" : "pipe",
      env: {
        ...process.env,
        GIT_INDEX_FILE: this.temporary,
        ...(!this.real && { GIT_OBJECT_DIRECTORY: this.objects }),
      },
    });
    if (result.error) throw result.error;
    if (result.status !== 0)
      throw new Error(result.stderr?.trim() || "Could not prepare the proposed commit.");
    return result.stdout?.trimEnd() ?? "";
  }

  assertCurrent() {
    if (
      !this.original.equals(bytes(this.index)) ||
      JSON.stringify(status(this.root, this.overrides)) !== JSON.stringify(this.files)
    )
      throw new Error("Changes since review. Check git status and review again.");
  }

  private checkSelection(selection: Selection) {
    // Adding a replacement can also implicitly remove a conflicting ancestor
    // or descendant. Compare exact paths, counting both sides of a rename.
    const paths = this.run(["diff", "--cached", "--no-renames", "--name-only", "-z"]);
    const changed = new Set(paths.split("\0").filter(Boolean));
    const allowed = new Set<string>();
    for (const file of this.files) {
      if (!selection.paths.has(file.path)) continue;
      // Restoring an excluded parent can drop a staged child from the proposal.
      if (file.staged && !(file.working && selection.expand) && !changed.has(file.path))
        throw new Error(
          `Cannot include the staged change to ${visible(file.path)} with this selection. Select the related deletion too.`,
        );
      allowed.add(file.path.replace(/\/$/, ""));
      if (file.from && file.staged === "R") allowed.add(file.from);
    }
    for (const path of changed) {
      if (!allowed.has(path))
        throw new Error(
          `The selection would also change ${visible(path)}. Select both changes or stage them separately.`,
        );
    }
  }

  // Start from the user's staged blobs, dropping only explicitly deselected entries.
  prepare(selection: Selection, execute = false) {
    this.assertCurrent();
    this.real = execute;
    if (this.original.length) {
      writeFileSync(this.temporary, this.original);
      // A newer timestamp can hide same-size edits made in the index write interval.
      // Keep Git's racy-clean check active on the copied index.
      utimesSync(this.temporary, this.timestamp, this.timestamp);
    } else this.run(["read-tree", "--empty"]);
    this.excluded = this.files
      .filter((f) => f.staged && !selection.paths.has(f.path))
      .flatMap((f) => (f.from && f.staged === "R" ? [f.path, f.from] : [f.path]));
    if (this.excluded.length) {
      if (execute) this.originalTree = this.run(["write-tree"]);
      this.run(["reset", "-q"], this.excluded);
    }
    // Even a literal pathspec recurses if a deleted file is now a directory.
    // Remove the exact index entry first, then add only selected replacements.
    const remove: string[] = [],
      add: string[] = [];
    for (const f of this.files) {
      if (!selection.paths.has(f.path) || !f.working || (f.staged && !selection.expand)) continue;
      if (f.working === "D") remove.push(f.path);
      else add.push(f.path);
    }
    if (remove.length) this.run(["update-index", "--force-remove", "-z", "--stdin"], remove);
    if (add.length) this.run(["add", "-A"], add);
    if (selection.paths.size < this.files.length) this.checkSelection(selection);
    const tree = this.run(["write-tree"]);
    if (execute && tree !== this.reviewedTree)
      throw new Error("Selected files changed since review. Review again.");
    this.reviewedTree = tree;
    return execute ? "" : this.run(["diff", "--cached", "--shortstat"]);
  }

  summary(verbose: boolean) {
    const parts = this.run(["diff", "--cached", "--name-status", "--find-renames", "-z"]).split(
      "\0",
    );
    const path = (name: string) => visible(verbose ? join(this.root, name) : name);
    const lines: string[] = [];
    for (let i = 0; i < parts.length - 1; i++) {
      const code = parts[i]![0]!;
      const from = code === "R" || code === "C" ? path(parts[++i]!) + " → " : "";
      lines.push(code + "  " + from + path(parts[++i]!));
    }
    return lines;
  }

  diff(pager: boolean) {
    return this.run(
      [...(pager ? ["--paginate"] : []), "diff", "--cached", "--no-ext-diff", "--no-textconv"],
      undefined,
      pager,
    );
  }

  // Git committed through the alternate index. Restore excluded staged entries
  // there before installing it with a single rename under the real index lock.
  reconcile(lock: string) {
    if (!this.original.equals(bytes(this.index)))
      throw new Error("The staging area changed independently. Check git status.");
    if (this.excluded.length)
      this.run(["restore", "--staged", "--source=" + this.originalTree], this.excluded);
    copyFileSync(this.temporary, lock);
    const timestamp = Math.floor(statSync(this.temporary).mtimeMs / 1000);
    utimesSync(lock, timestamp, timestamp);
  }
}
