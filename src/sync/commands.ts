import { requireBash } from "../utils/requirements";
import { Declined } from "../prompts/navigation";
import { randomUUID } from "node:crypto";
import { readFileSync, lstatSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { loadConfiguration } from "../config/resolve";
import { captureCheckout, recheck } from "../open/checkout";
import { commandTrust } from "../config/trust";
import { runCommands } from "../new/commands";
import { interactive, Output, visible } from "../new/output";
import { choose, commandList } from "../prompts/new";
import { locks } from "../utils/detect";
import { git } from "../utils/git";
import { list, message, type Plan, type Options } from "./plan";

export class StopSync extends Declined {}
export class Approvals {
  private choices = new Map<string, boolean>();
  constructor(readonly main: string) {}
  async allow(commands: string[], purpose: "sync" | "repair", out: Output, validate: () => void) {
    const trust = commandTrust(this.main, commands, purpose);
    const key = JSON.stringify([purpose, commands]);
    const previous = this.choices.get(key);
    if (previous === false) return false;
    if (previous || trust.approved()) {
      validate();
      return true;
    }
    out.line(
      "◇  " +
        (purpose === "sync" ? "Post-sync commands" : "Lockfile repair") +
        "\n" +
        commandList(commands),
    );
    if (!interactive)
      throw new Error(
        "Command approval required. Review these commands in an interactive terminal.",
      );
    out.warn("Package managers and project commands can execute code from this worktree.");
    out.line(
      "│  Your decision applies to identical commands for this task in every worktree in this sync.",
    );
    const choice = await choose(
      purpose === "sync"
        ? "Allow these commands to run after syncing?"
        : "Allow these commands to repair the lockfile?",
      ["Allow for this sync", "Always allow for this project", "Skip commands", "Cancel"],
      "Skip commands",
    );
    if (choice === "Cancel") throw new StopSync("Cancelled. Check the completed updates above.");
    // Do not remember or run an approval collected for a different checkout.
    if (choice !== "Skip commands") validate();
    if (choice === "Always allow for this project") trust.remember();
    const allowed = choice !== "Skip commands";
    this.choices.set(key, allowed);
    return allowed;
  }
}

const lockMap = new Map(Object.entries(locks));
const dependencies = new Set([".nvmrc", "package.json", ...lockMap.keys()]);
function manifest(content: string) {
  const pkg = JSON.parse(content);
  const declared = typeof pkg.packageManager === "string" ? pkg.packageManager : undefined;
  const workspaces = Array.isArray(pkg.workspaces) ? pkg.workspaces : pkg.workspaces?.packages;
  return {
    declared,
    workspaces: Array.isArray(workspaces)
      ? workspaces.filter((p): p is string => typeof p === "string")
      : [],
  };
}

function manager(declared: string | undefined, files: string[]) {
  const detected = new Set(files.map((f) => lockMap.get(f)).filter(Boolean));
  const name = declared?.split("@")[0] ?? (detected.size === 1 ? [...detected][0] : undefined);
  if (!name || !Object.values(locks).includes(name)) return;
  const frozen = detected.has(name);
  const modernYarn = name === "yarn" && !!declared && !declared.startsWith("yarn@1.");
  const install =
    name === "npm"
      ? frozen
        ? "npm ci"
        : "npm install"
      : name + " install" + (frozen ? (modernYarn ? " --immutable" : " --frozen-lockfile") : "");
  return { name, install, modernYarn };
}

function inRoot(root: string, cmd: string) {
  return root === "." ? cmd : "(cd -- './" + root.replaceAll("'", "'\\''") + "' && " + cmd + ")";
}

// Read the candidate tree for a dry run. The real run uses the final merged files.
export function steps(
  plan: Pick<Plan, "tree" | "repo" | "settings" | "commit">,
  opts: Pick<Options, "commands" | "install" | "dryRun">,
  out: Output,
) {
  const { tree, repo } = plan;
  const root = tree.path;
  const settings = opts.dryRun ? plan.settings : loadConfiguration(repo, true).settings;
  const after = opts.dryRun ? plan.commit : "HEAD";
  const before = opts.dryRun ? git(root, ["merge-base", tree.head, after]) : tree.head;
  const changed = list(
    git(root, ["diff", "--name-only", "--no-renames", "-z", before, after, "--"]),
  ).filter((f) => dependencies.has(basename(f)));
  const installs: string[] = [];
  const custom = opts.commands ? settings.postSyncCommands : undefined;
  const paths = opts.dryRun
    ? new Set(list(git(root, ["ls-tree", "-rz", "--name-only", after])))
    : undefined;
  const has = (file: string) =>
    paths ? paths.has(file) : !!lstatSync(join(root, file), { throwIfNoEntry: false })?.isFile();
  const read = (file: string) =>
    paths ? git(root, ["show", after + ":" + file]) : readFileSync(join(root, file), "utf8");
  if (changed.length && (opts.install ?? settings.installDependenciesOnSync)) {
    const roots = new Set<string>();
    for (const file of changed) {
      let dir = dirname(file);
      for (;;) {
        const pkg = join(dir, "package.json");
        if (has(pkg)) {
          const { declared, workspaces } = manifest(read(pkg));
          const files = Object.keys(locks).filter((f) => has(join(dir, f)));
          // A nested manifest needs an owning workspace or its own lockfile.
          const sub = dir === "." ? dirname(file) : dirname(file).slice(dir.length + 1);
          const member =
            workspaces.some((pattern) => new Bun.Glob(pattern).match(sub)) ||
            has(join(dir, "pnpm-workspace.yaml"));
          if ((dir === dirname(file) && (dir === "." || files.length)) || member) {
            if (!roots.has(dir)) {
              roots.add(dir);
              const pm = manager(declared, files);
              if (pm) installs.push(inRoot(dir, pm.install));
              else
                out.warn(
                  "Could not determine the package manager in " +
                    visible(dir) +
                    ". Check dependencies manually.",
                );
            }
            break;
          }
        }
        if (dir === ".") {
          out.warn(
            "No supported package root for " + visible(file) + ". Check dependencies manually.",
          );
          break;
        }
        dir = dirname(dir);
      }
    }
  }
  const commands = [...installs, ...(custom ?? [])];
  if (commands.length && has(".nvmrc") && commands[0] !== "nvm use") commands.unshift("nvm use");
  return {
    commands,
    prerequisites: commands.length - (custom?.length ?? 0),
    dependencies: changed.length > 0,
    custom: custom?.length ?? 0,
  };
}

export async function postSync(plan: Plan, opts: Options, out: Output, approvals: Approvals) {
  const { tree, repo } = plan;
  const revision = git(tree.path, ["rev-parse", "HEAD"]);
  const proposed = steps(plan, opts, out);
  const { commands, prerequisites } = proposed;
  if (!commands.length) return;
  const target = captureCheckout(repo, tree.path, tree.branch, revision);
  const validate = () => {
    recheck(repo, target, "Review the updated checkout before running commands.");
    if (JSON.stringify(steps(plan, opts, out)) !== JSON.stringify(proposed))
      throw new Error(
        "Post-sync commands changed during review. Inspect .worktree.json before running them manually.",
      );
  };
  requireBash("--no-commands --no-install");
  if (!(await approvals.allow(commands, "sync", out, validate))) {
    out.line("│  Post-sync commands skipped.");
    return;
  }
  const result = await runCommands(plan.tree.path, commands, out, interactive, {
    title: "Post-sync commands",
    prerequisites,
  });
  if (!result.complete)
    throw new Error("Post-sync commands incomplete. Run the remaining steps manually.");
}

type Conflict = { contents: Buffer; stages: string };

function unmerged(path: string, file: string) {
  return git(path, ["--literal-pathspecs", "ls-files", "-u", "-z", "--", file]);
}

// Keep Git's original conflict text (including labels and conflict style) until
// the entire repair is staged. Never roll back another resolution or the index.
function restoreConflicts(path: string, snapshots: Map<string, Conflict>, out: Output) {
  for (const [file, original] of snapshots) {
    try {
      if (unmerged(path, file) !== original.stages)
        throw new Error("The conflict's index entries changed.");
      const target = join(path, file);
      const stat = lstatSync(target, { throwIfNoEntry: false });
      if (realpathSync(dirname(target)) !== dirname(target) || (stat && !stat.isFile()))
        throw new Error("The file or its parent directory changed.");
      if (stat && readFileSync(target).equals(original.contents)) continue;
      const temp = join(dirname(target), ".worktree-restore-" + randomUUID());
      try {
        writeFileSync(temp, original.contents, { flag: "wx", mode: 0o644 });
        renameSync(temp, target);
      } finally {
        rmSync(temp, { force: true });
      }
    } catch (error) {
      out.warn(
        "Could not restore " +
          visible(file) +
          ". " +
          message(error) +
          " Review it manually before staging.",
      );
    }
  }
}

// Check the complete set before taking either side. Each supported root must
// have one regular lockfile with three index stages and its own manifest.
export async function repair(plan: Plan, files: string[], out: Output, approvals: Approvals) {
  const path = plan.tree.path;
  const regular = (f: string) => !!lstatSync(join(path, f), { throwIfNoEntry: false })?.isFile();
  const commands: string[] = [];
  const stages = () => git(path, ["ls-files", "-s", "-z"]);
  const index = stages();
  const manifests = new Map<string, string>();
  const snapshots = new Map<string, Conflict>();
  for (const file of files) {
    const dir = dirname(file);
    const lock = basename(file);
    const pkg = join(dir, "package.json");
    if (
      !["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lock"].includes(lock) ||
      !regular(file) ||
      !regular(pkg)
    )
      return false;
    const conflict = unmerged(path, file);
    const entries = list(conflict);
    if (entries.length !== 3 || !entries.every((entry) => entry.startsWith("100644 ")))
      return false;
    const contents = readFileSync(join(path, pkg), "utf8");
    manifests.set(pkg, contents);
    const { declared } = manifest(contents);
    const locksHere = Object.keys(locks).filter((f) => regular(join(dir, f)));
    const pm = manager(declared, locksHere);
    if (locksHere.length !== 1 || !pm || pm.name !== lockMap.get(lock) || !Bun.which(pm.name))
      return false;
    if (dir !== "." && (regular(join(dir, ".nvmrc")) || regular("pnpm-workspace.yaml")))
      return false;
    const cmd =
      pm.name === "npm"
        ? "npm install --package-lock-only --ignore-scripts"
        : pm.name === "yarn"
          ? pm.modernYarn
            ? "yarn install --mode=update-lockfile"
            : "yarn install --ignore-scripts"
          : pm.name + " install --lockfile-only --ignore-scripts";
    snapshots.set(file, { contents: readFileSync(join(path, file)), stages: conflict });
    commands.push(inRoot(dir, cmd));
  }
  if (regular(".nvmrc")) commands.unshift("nvm use");
  const target = captureCheckout(
    plan.repo,
    path,
    plan.strategy === "rebase" ? undefined : plan.tree.branch,
    git(path, ["rev-parse", "HEAD"]),
  );
  const validate = () => {
    recheck(plan.repo, target, "Review the conflict manually.");
    if (
      regular(".nvmrc") !== (commands[0] === "nvm use") ||
      [...manifests].some(
        ([file, text]) => !regular(file) || readFileSync(join(path, file), "utf8") !== text,
      ) ||
      stages() !== index ||
      files.some(
        (file) =>
          !regular(file) || !snapshots.get(file)!.contents.equals(readFileSync(join(path, file))),
      )
    )
      throw new Error("Conflict changed during review. Resolve it manually.");
  };
  requireBash("--no-resolve-lockfiles");
  if (!(await approvals.allow(commands, "repair", out, validate))) return false;
  const status = () =>
    git(path, [
      "status",
      "--porcelain",
      "-z",
      "--untracked-files=all",
      "--",
      ".",
      ...files.map((file) => ":(exclude,literal)" + file),
    ]);
  const prior = status();
  try {
    // Stage 2 in a rebase includes the base plus all previously replayed commits.
    git(path, [
      "--literal-pathspecs",
      "checkout",
      plan.strategy === "rebase" ? "--ours" : "--theirs",
      "--",
      ...files,
    ]);
    const seeds = files.map((file) => readFileSync(join(path, file)));
    const result = await runCommands(path, commands, out, interactive, {
      title: "Resolving " + files.map(visible).join(", "),
      prerequisites: commands.length,
    });
    if (!result.complete || status() !== prior || stages() !== index)
      throw new Error("Could not verify lockfile repair. Review the working tree and index.");
    for (const [i, file] of files.entries()) {
      if (!regular(file)) throw new Error("Missing regenerated lockfile.");
      const contents = readFileSync(join(path, file));
      if (contents.equals(seeds[i]!))
        throw new Error("Regeneration kept only the base lockfile. Review both sides manually.");
      const lock = contents.toString();
      if (!lock.trim() || /^(<<<<<<<|=======|>>>>>>>)/m.test(lock))
        throw new Error("Regenerated lockfile is incomplete.");
      if (basename(file) === "package-lock.json") JSON.parse(lock);
    }
    git(path, ["--literal-pathspecs", "add", "--", ...files]);
    return true;
  } catch (error) {
    restoreConflicts(path, snapshots, out);
    throw error;
  }
}
