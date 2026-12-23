import { spawn } from "node:child_process";
import { closeSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { loadConfiguration } from "../config/resolve";
import { visible } from "../new/output";
import { Cancelled } from "../prompts/navigation";
import { git, type Repository } from "../utils/git";
import { remaining, status, type Selection, type Snapshot } from "./index";
import type { Options } from "./message";
import { head, inspectCommit, pushAdvice } from "./safety";

export async function execute(
  repo: Repository,
  state: ReturnType<typeof inspectCommit>,
  snapshot: Snapshot,
  opts: Options,
  selection: Selection,
  text?: string,
) {
  const { root } = repo;
  const { branch, tip } = state;
  const lock = snapshot.index + ".lock";
  closeSync(openSync(lock, "wx"));
  let locked = true;
  try {
    snapshot.prepare(selection, true);
    if (
      JSON.stringify(
        inspectCommit(repo, loadConfiguration(repo, true).settings.baseBranch, opts),
      ) !== JSON.stringify(state)
    )
      throw new Error("Branch or publication status changed. Review the commit again.");
    snapshot.assertCurrent();
    const result = await runGit(snapshot, opts, text);
    const after = head(root);
    if (!after || after === tip) {
      const left = remaining(status(root));
      if (left) console.error("Remaining · " + left);
      if (result.interrupted) throw new Cancelled();
      throw new Error(
        "No commit was created. Check git status and resolve the issue before retrying.",
      );
    }
    // A failure after HEAD moved must never look like an invitation to retry.
    process.exitCode = 3;
    const actual = git(root, ["log", "-1", "--format=%h · %s", after]);
    console.log(
      "◇  " + (opts.amend ? "Commit amended" : "Commit created") + "\n│  " + visible(actual),
    );
    if (
      !result.success ||
      git(root, ["symbolic-ref", "-q", "HEAD"], true) !== "refs/heads/" + branch
    ) {
      if (result.interrupted) throw new Cancelled();
      throw new Error(
        "HEAD changed during execution. Inspect git log and git status before continuing.",
      );
    }
    snapshot.reconcile(lock);
    renameSync(lock, snapshot.index);
    locked = false;
    const stats = git(root, ["show", "--format=", "--shortstat", after]).trim();
    if (stats) console.log("│  " + stats);
    const left = remaining(status(root));
    if (left) console.log("│  " + left + " remaining");
    if (result.interrupted) throw new Cancelled();
    if (result.postFailure)
      throw new Error(
        "The " +
          result.postFailure +
          " hook failed after the commit. Review its output before continuing.",
      );
    process.exitCode = 0;
    try {
      pushAdvice(root, branch, tip, !!opts.amend);
    } catch {
      console.error("Check git status before pushing.");
    }
  } finally {
    if (locked) rmSync(lock, { force: true });
  }
}

// Git ignores post-commit exit codes. Read Git's own hook events when available,
// without wrapping hooks, interpreting their output or overriding user tracing.
function failedPostHook(trace: string) {
  try {
    const hooks = new Map<string, string>();
    for (const line of readFileSync(trace, "utf8").split("\n")) {
      if (!line) continue;
      const event = JSON.parse(line);
      const key = event.sid + ":" + event.child_id;
      if (
        event.event === "child_start" &&
        ["post-commit", "post-rewrite"].includes(event.hook_name)
      )
        hooks.set(key, event.hook_name);
      if (event.event === "child_exit" && event.code && hooks.has(key)) return hooks.get(key);
    }
  } catch {
    // Missing or incomplete tracing cannot establish the result of a hook.
  }
}

async function runGit(snapshot: Snapshot, opts: Options, text?: string) {
  const args = ["commit", "--quiet", "--cleanup=verbatim"];
  if (opts.amend) args.push("--amend");
  if (opts.verify === false) args.push("--no-verify");
  if (text === undefined) args.push("--no-edit");
  else {
    const file = join(snapshot.dir, "message");
    writeFileSync(file, text + "\n");
    args.push("-F", file);
  }
  const trace = join(snapshot.dir, "git-events");
  let interrupted = false;
  const child = spawn("git", args, {
    cwd: snapshot.root,
    stdio: ["ignore", "inherit", "inherit"],
    env: {
      ...process.env,
      GIT_INDEX_FILE: snapshot.temporary,
      GIT_TRACE2_EVENT: process.env.GIT_TRACE2_EVENT ?? trace,
    },
  });
  const stop = () => {
    interrupted = true;
    child.kill("SIGINT");
  };
  process.on("SIGINT", stop);
  try {
    const result = await new Promise<{ success: boolean; interrupted: boolean }>(
      (resolve, reject) => {
        child.once("error", reject);
        child.once("close", (code, signal) =>
          resolve({
            success: code === 0,
            interrupted: interrupted || signal === "SIGINT" || code === 130,
          }),
        );
      },
    );
    return { ...result, postFailure: failedPostHook(trace) };
  } finally {
    process.off("SIGINT", stop);
  }
}
