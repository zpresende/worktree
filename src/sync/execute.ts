import { configName, git } from "../utils/git";
import { directoryEditor } from "../utils/editor";
import { interactive, Output, visible } from "../new/output";
import { answer, Cancelled, checklist } from "../prompts/navigation";
import { choose, commandList } from "../prompts/new";
import { loadConfiguration, mergeSettings, projectAtRevision } from "../config/resolve";
import { commandTrust } from "../config/trust";
import { list, message, type Options, type Plan } from "./plan";
import { Approvals, postSync, repair, steps, StopSync } from "./commands";

function previewSettings(plan: Plan, out: Output) {
  const { tree, commit, fastForward, repo } = plan;
  const common = fastForward ? tree.head : git(tree.path, ["merge-base", tree.head, commit]);
  const changed = (ref: string) =>
    git(tree.path, ["diff", "--name-only", common, ref, "--", configName]);
  if (!changed(commit)) return plan.settings;
  if (!fastForward && changed(tree.head)) {
    out.warn(
      "Both branches changed .worktree.json. Command estimates use current settings and may change after sync.",
    );
    return plan.settings;
  }
  const project = projectAtRevision(repo.main, commit);
  return mergeSettings(loadConfiguration(undefined, true).global, project);
}

export function previewSteps(plan: Plan, opts: Options, out: Output) {
  return steps({ ...plan, settings: previewSettings(plan, out) }, { ...opts, dryRun: true }, out);
}

export function preview(plan: Plan, opts: Options, out: Output) {
  const { tree, base, remote, incoming, strategy, fastForward } = plan;
  out.line(
    "│  Branch          " +
      tree.branch +
      "\n│  Base            " +
      base +
      "\n│  Strategy        " +
      { merge: "Merge", rebase: "Rebase", "ff-only": "Fast-forward only" }[strategy] +
      (fastForward && incoming ? " (fast-forward)" : ""),
  );
  if (remote) out.line("│  Fetch planned   " + (opts.fetch ? remote : "Disabled"));
  out.line("│  Incoming        " + incoming + " commit" + (incoming === 1 ? "" : "s"));
  if (!incoming) {
    out.line("│  Already up to date with " + base + ".");
    return;
  }
  if (plan.published && !opts.allowPublishedRebase)
    out.line("│  Published commits · Rebase approval required");
  const { commands, custom, dependencies } = previewSteps(plan, opts, out);
  out.line("│  Dependencies    " + (dependencies ? "Changes detected" : "No changes detected"));
  out.line("│  Post-sync       " + custom + " command" + (custom === 1 ? "" : "s"));
  if (commands.length) {
    out.line("◇  Estimated commands\n" + commandList(commands));
    if (!commandTrust(plan.repo.main, commands, "sync").approved())
      out.line("│  Command approval required");
  }
}

export function conflicts(path: string) {
  return list(git(path, ["diff", "--name-only", "--diff-filter=U", "-z"]));
}
export function recovery(
  plan: Plan,
  op: "merge" | "rebase",
  files: string[],
  out: Output,
  current: string,
) {
  const { path, branch } = plan.tree;
  const label = op === "merge" ? "Merge" : "Rebase";
  if (files.length)
    out.warn(`${label} conflicts in ${branch}\n` + files.map((f) => "  " + visible(f)).join("\n"));
  else out.warn(`${label} paused on ${branch}.`);
  if (path !== current) out.line(out.cd(path));
  out.line(
    files.length
      ? "Resolve the conflicts and stage the resolved files."
      : "Review the staged changes and address the Git error before continuing.\n  git status",
  );
  out.line(
    "Continue the " +
      op +
      "\n  git " +
      op +
      " --continue\nAbort the " +
      op +
      "\n  git " +
      op +
      " --abort",
  );
  out.line(
    "Sync paused. After continuing, check dependencies and run any remaining post-sync commands manually.",
  );
  if (plan.settings.postSyncCommands?.length) out.line(commandList(plan.settings.postSyncCommands));
}

export async function offerEditor(plans: Plan[], out: Output) {
  if (!interactive) return;
  const choices = plans.flatMap(({ settings, tree }) => {
    const editor = directoryEditor(settings.editor, settings.fallbackEditor, settings.editorWindow);
    return editor ? [{ tree, editor }] : [];
  });
  if (!choices.length) return;
  const selected =
    choices.length === 1
      ? (await choose(
          "Open the worktree in " + choices[0]!.editor.name + " to resolve the conflicts?",
          ["Yes", "No"],
        )) === "Yes"
        ? [choices[0]!.tree.path]
        : []
      : answer(
          await checklist({
            message: "Which worktrees would you like to open to resolve conflicts?",
            options: choices.map(({ tree }) => ({ value: tree.path, label: tree.branch })),
            required: false,
          }),
        );
  for (const { tree, editor } of choices)
    if (selected.includes(tree.path) && !editor.launch(tree.path, process.env, out.verbose))
      out.warn("Could not open " + visible(tree.path));
}

function pushAdvice(plan: Plan, out: Output) {
  const { tree, remote } = plan;
  if (!remote) return;
  const { path, branch, head } = tree;
  const [upstream, push] = git(path, [
    "for-each-ref",
    "--format=%(upstream)%09%(push)",
    "refs/heads/" + branch,
  ]).split("\t");
  const quote = "'" + branch!.replaceAll("'", "'\\''") + "'";
  if (!upstream) {
    if (remote === "origin" && !git(path, ["branch", "-r", "--list", "origin/" + branch]))
      out.line("◇  Publish this branch\n│  git push -u origin " + quote);
    return;
  }
  if (upstream !== "refs/remotes/" + remote + "/" + branch || push !== upstream) return;
  const tip = git(path, ["rev-parse", "--verify", "--end-of-options", upstream]);
  if (!git(path, ["rev-list", "-1", tip + "..HEAD"])) return;
  if (!git(path, ["rev-list", "-1", "HEAD.." + tip])) out.line("◇  Ready to push\n│  git push");
  else if (
    plan.published &&
    plan.strategy === "rebase" &&
    plan.upstream === upstream &&
    !git(path, ["rev-list", "-1", head + ".." + tip])
  )
    out.warn(
      "Published history has changed. Review the changes before pushing.\n  git push --force-with-lease",
    );
}

export async function execute(
  plan: Plan,
  opts: Options,
  out: Output,
  approvals: Approvals,
  bulk: boolean,
  onChange: () => void,
) {
  const { tree, base, commit, incoming, fastForward, strategy } = plan;
  const { path, branch } = tree;
  if (!incoming) {
    out.line((bulk ? "◇  " : "└  ") + branch + " · Already up to date with " + base + ".");
    return;
  }
  const rebase = strategy === "rebase" && !fastForward;
  const operation = rebase ? "rebase" : "merge";
  const config = [
    "-c",
    "rerere.enabled=false",
    "-c",
    "merge.autoStash=false",
    "-c",
    "rebase.autoStash=false",
    "-c",
    "rebase.updateRefs=false",
    "-c",
    "core.editor=true",
    "-c",
    "submodule.recurse=false",
  ];
  const args = rebase
    ? ["rebase", "--no-autostash", "--no-fork-point", commit]
    : [
        "merge",
        "--no-edit",
        "--no-squash",
        "--commit",
        "--no-overwrite-ignore",
        "--no-autostash",
        fastForward ? "--ff-only" : "--ff",
        commit,
      ];
  const label = fastForward
    ? "Fast-forwarded to " + base
    : rebase
      ? "Rebased onto " + base
      : "Merged " + incoming + " commit" + (incoming === 1 ? "" : "s") + " from " + base;
  out.line("◇  " + branch);
  let next = args;
  const attempted = new Set<string>();
  for (;;) {
    try {
      await out.git(
        path,
        [...config, ...next],
        (rebase ? "Rebasing onto " : "Merging ") + base,
        label,
        { GIT_EDITOR: "true", GIT_SEQUENCE_EDITOR: "true" },
      );
      break;
    } catch (e) {
      if (e instanceof Cancelled) throw e;
      const files = conflicts(path);
      if (!files.length) throw e;
      onChange();
      const step = git(path, ["ls-files", "-u", "-z"]) + git(path, ["rev-parse", "HEAD"]);
      if (attempted.has(step) || !(opts.resolveLockfiles ?? plan.settings.autoResolveLockfiles))
        throw e;
      attempted.add(step);
      if (!(await repair(plan, files, out, approvals))) throw e;
      next = [operation, "--continue"];
    }
  }
  onChange();
  if (
    git(path, ["symbolic-ref", "-q", "HEAD"], true) !== "refs/heads/" + branch ||
    git(path, ["rev-list", "-1", "HEAD.." + commit])
  )
    throw new Error("Git did not complete the expected update. Check git status.");
  try {
    await postSync(plan, opts, out, approvals);
  } catch (e) {
    if (e instanceof Cancelled || e instanceof StopSync) throw e;
    throw new Error("Branch updated. " + message(e) + "\n" + out.cd(path), { cause: e });
  }
  if ((!bulk || opts.verbose) && opts.fetch)
    try {
      pushAdvice(plan, out);
    } catch {
      out.warn("Check git status before pushing.");
    }
}
