import { Declined, answer, confirmHidden, selectionSummary } from "./navigation";
import { AutocompletePrompt } from "@clack/core";
import * as p from "@clack/prompts";
import { styleText } from "node:util";
import { interactive, visible, type Output } from "../new/output";
import { risks, type Action, type Options, type Plan } from "../remove/inspect";
import { choose } from "./new";

export function name(plan: Plan, out: Output) {
  if (plan.review) return plan.tree.branch + " · GitHub PR #" + plan.review.number;
  return (
    plan.tree.branch ??
    `${visible(out.directory(plan.tree.path))} (detached ${plan.tree.head.slice(0, 8)})`
  );
}

export async function pick(
  pool: Plan[],
  out: Output,
  initial: Plan[] = [],
  message = "Which worktrees would you like to remove?",
) {
  if (!pool.length) throw new Error("No eligible worktrees to select.");
  const options = pool.map((plan) => ({
    value: plan.tree.path,
    label: [name(plan, out), ...risks(plan, !!plan.keepReason)].join("  "),
  }));
  const paths = await pickPaths(
    options,
    message,
    initial.map((p) => p.tree.path),
  );
  return pool.filter((plan) => paths.includes(plan.tree.path));
}
export async function pickPaths(
  options: { label: string; value: string; disabled?: boolean }[],
  message: string,
  initial: string[],
  sync?: "sync" | "preview",
) {
  for (;;) {
    let hidden: string[] = [];
    const prompt = new AutocompletePrompt({
      options,
      multiple: true,
      initialValue: initial,
      filter: (input, option) => option.label.toLowerCase().includes(input.toLowerCase()),
      validate: (values) =>
        Array.isArray(values) && values.length ? undefined : "Select at least one worktree.",
      render() {
        const title = `${p.symbol(this.state)}  ${message}`;
        const visiblePaths = new Set(this.filteredOptions.map((item) => item.value));
        hidden = options
          .filter(
            (item) => this.selectedValues.includes(item.value) && !visiblePaths.has(item.value),
          )
          .map((item) => item.label.trim());
        const count = selectionSummary(this.selectedValues.length, hidden).join("\n");
        if (this.state === "submit" || this.state === "cancel") return title + "\n" + count;
        const lines = p.limitOptions({
          cursor: this.cursor,
          options: this.filteredOptions,
          rowPadding: 8,
          columnPadding: 5,
          style: (item, active) => {
            const mark = item.disabled
              ? "–"
              : this.selectedValues.includes(item.value)
                ? p.S_CHECKBOX_SELECTED
                : p.S_CHECKBOX_INACTIVE;
            return styleText(
              active ? "cyan" : "dim",
              (active ? "› " : "  ") + mark + " " + item.label,
            );
          },
        });
        return [
          title,
          "│  Search  " + this.userInputWithCursor,
          ...(lines.length ? lines : ["No matches"]).map((line) => "│  " + line),
          count,
          this.state === "error" ? "│  " + this.error : "",
          "└  ↑/↓ to navigate · Space to select · Enter to " + (sync ? "continue" : "review"),
        ]
          .filter(Boolean)
          .join("\n");
      },
    });
    // Space toggles the first match, even before an arrow key has been pressed.
    prompt.isNavigating = true;
    prompt.on("key", () => {
      prompt.isNavigating = true;
    });
    const paths = answer(await prompt.prompt());
    if (!Array.isArray(paths)) return [];
    if (!sync || !hidden.length || (await confirmHidden(sync, hidden))) return paths;
    initial = paths;
  }
}

function show(action: Action, out: Output, detail: boolean) {
  const { plan, keep } = action;
  const { tree, commits, ignored, changes, generated, remoteBranches } = plan;
  const warnings = risks(plan, keep);
  const mark = warnings.length ? styleText("yellow", "▲") : styleText("green", "✓");
  out.line(`│  ${mark} ${name(plan, out)}`);
  if (detail) out.line("│    Directory      " + visible(out.directory(tree.path)));
  if (tree.branch && (detail || keep)) {
    out.line(
      "│    Local branch   " +
        (keep ? "Keep" : "Delete") +
        (plan.keepReason ? " (" + plan.keepReason + ")" : ""),
    );
  }
  if (remoteBranches.length)
    out.line("│    Remote branch  Keep " + remoteBranches.join(", ") + " (cached)");
  if (commits.length) {
    out.line("│    Unpublished commits" + (keep ? " (kept)" : " — deletion requires approval"));
    for (const commit of commits) out.line("│      " + visible(commit));
  }
  if (changes.length) out.line("│    Uncommitted changes");
  if (ignored.length) out.line("│    Ignored files require approval");
  const files = [
    ...changes,
    ...ignored.map((file) => "Ignored    " + file),
    ...generated.map((file) => "Generated  " + file),
  ];
  for (const file of out.verbose ? files : files.slice(0, 10)) out.line("│      " + file);
  if (!out.verbose && files.length > 10)
    out.line(`│      ${files.length - 10} more. Use --verbose to see all paths.`);
}

async function decision(question: string, choices: string[]) {
  const value = await choose(question, ["Cancel", ...choices]);
  if (value === "Cancel") throw new Declined("Cancelled. No changes made.");
  return value;
}

function count(actions: Action[]) {
  const n = actions.length,
    branches = actions.filter((a) => !a.keep).length;
  return `${n} worktree${n === 1 ? "" : "s"} and ${branches} local branch${branches === 1 ? "" : "es"}`;
}

export async function review(selected: Plan[], pool: Plan[], opts: Options, out: Output) {
  let edited = false;
  for (;;) {
    const actions = selected.map((plan) => ({
      plan,
      keep: !!(opts.keepBranch || plan.keepReason),
    }));
    const multi = actions.length > 1 || !!opts.all || edited;
    const risky = actions.filter((a) => risks(a.plan, a.keep).length);
    const safe = actions.filter((a) => !risky.includes(a));
    out.line(opts.dryRun ? "◇  Dry run · No changes will be made" : "◇  Review removal");
    for (const action of actions) show(action, out, !!(out.verbose || opts.dryRun || !multi));
    if (multi && !opts.dryRun) out.line("│  Selected for removal · " + count(actions));
    if (opts.dryRun) {
      out.line(
        "└  " +
          count(actions) +
          (risky.length ? " selected. Review warnings before removal." : " would be removed."),
      );
      return [];
    }
    const automatic = opts.yes && !edited;
    if (!interactive) {
      if (!opts.yes) throw new Error("Run interactively or supply --yes to confirm removal.");
      for (const { plan, keep } of actions) {
        if (!keep && plan.commits.length)
          throw new Error("Unpublished commits. Use --keep-branch or review interactively.");
        if (plan.ignored.length) throw new Error("Ignored files require interactive approval.");
        if (plan.changes.length && !opts.force)
          throw new Error(
            "Uncommitted changes. Review interactively or use --force with one target.",
          );
      }
      return actions;
    }
    if (multi && !opts.all && safe.length && risky.length && !edited) {
      const option = await decision("How would you like to proceed?", [
        "Remove safe worktrees",
        "Review warnings",
        "Edit selection",
      ]);
      if (option === "Remove safe worktrees") {
        for (const a of risky) out.warn("Skipped " + name(a.plan, out));
        return safe;
      }
      if (option === "Edit selection") {
        selected = await pick(pool, out, selected);
        edited = true;
        continue;
      }
    }
    let approved = false;
    const bulkDiscard =
      opts.all && opts.force && !edited && actions.some((a) => a.plan.changes.length);
    for (const action of risky) {
      const { plan } = action;
      if (!action.keep && plan.commits.length) {
        const keep = "Remove worktree and keep local branch";
        action.keep =
          (await decision(
            "Unpublished commits in " + name(plan, out) + ". How would you like to proceed?",
            [keep, "Remove worktree and delete local branch"],
          )) === keep;
        approved = true;
      }
      if (
        plan.ignored.length ||
        (plan.changes.length && !bulkDiscard && !(opts.force && automatic))
      ) {
        await decision("Local files in " + name(plan, out) + " will be permanently discarded.", [
          "Discard changes and remove",
        ]);
        approved = true;
      }
    }
    if (automatic || (!multi && approved)) return actions;
    const first = actions[0]!;
    const question = multi
      ? `Remove ${count(actions)}?`
      : !first.plan.tree.branch
        ? "Remove this detached worktree?"
        : first.keep
          ? "Remove this worktree and keep its local branch?"
          : "Remove this worktree and its local branch?";
    const option = await decision(question, [
      bulkDiscard ? "Discard changes and remove" : multi ? "Remove worktrees" : "Remove",
      ...(multi ? ["Edit selection"] : []),
    ]);
    if (option !== "Edit selection") return actions;
    selected = await pick(pool, out, selected);
    edited = true;
  }
}
