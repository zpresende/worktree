import { displayPath } from "../utils/display-path";
import { Prompt } from "@clack/core";
import { reviewSettings } from "../add/review";
import { basename } from "node:path";
import { styleText } from "node:util";
import { git, type Repository } from "../utils/git";
import { visible } from "../new/output";
import { answer, confirmHidden, selectionSummary } from "../prompts/navigation";
import type { Tree } from "../remove/inspect";
import { activity } from "./history";
import { changes, check, label, state, type Target } from "./checkout";

type Row = { tree: Tree; target?: Target; badges: string[]; time: number; group: number };

function rows(repo: Repository, trees: Tree[]) {
  const recent = new Map(activity(repo).map(({ id, time }) => [id, time]));
  const records = reviewSettings(repo.main);
  const commits = new Map<string, number>();
  const heads = [...new Set(trees.map((t) => t.head).filter((h) => h && !/^0+$/.test(h)))];
  if (heads.length) {
    try {
      const log = git(repo.root, [
        "log",
        "--no-walk=unsorted",
        "--no-show-signature",
        "--format=%H %ct",
        ...heads,
        "--",
      ]);
      for (const line of log.split("\n")) {
        const [sha, time] = line.split(" ");
        if (sha && time) commits.set(sha, Number(time) * 1000);
      }
    } catch {
      /* Missing objects in an offline checkout can prevent reading commit dates. */
    }
  }
  const list: Row[] = trees.map((tree) => {
    try {
      const target = check(repo, tree, records);
      return {
        tree,
        target,
        badges: state(repo, target),
        time: Math.max(commits.get(tree.head) ?? 0, recent.get(target.id) ?? 0),
        group: tree.path === repo.root ? 2 : tree.path === repo.main ? 1 : 0,
      };
    } catch (error) {
      const message = (error as Error).message;
      return {
        tree,
        badges: [
          message.startsWith("Missing")
            ? "Missing"
            : /EACCES|EPERM/.test(message)
              ? "Inaccessible"
              : "Invalid",
        ],
        time: 0,
        group: 3,
      };
    }
  });
  return list.sort(
    (a, b) => a.group - b.group || b.time - a.time || label(a.tree).localeCompare(label(b.tree)),
  );
}

function score(text: string, query: string) {
  const value = text.toLowerCase();
  if (value === query) return 0;
  if (value.includes(query)) return 1 + value.indexOf(query) / value.length;
  let index = -1;
  for (const char of query) {
    index = value.indexOf(char, index + 1);
    if (index < 0) return Infinity;
  }
  return 2 + index;
}
function filter(list: Row[], query: string) {
  if (!query) return list;
  return list
    .map((row) => {
      const { branch, path } = row.tree;
      const fields = [
        branch ?? "",
        path,
        branch?.match(/(?:^|\/)([a-z][a-z0-9]*-\d+)(?:-|$)/i)?.[1] ?? "",
        row.target?.review?.number ?? "",
        row.target?.name ?? "",
      ];
      return { row, rank: Math.min(...fields.map((field) => score(field, query.toLowerCase()))) };
    })
    .filter((item) => Number.isFinite(item.rank))
    .sort(
      (a, b) =>
        Number(!a.row.target) - Number(!b.row.target) || a.rank - b.rank || b.row.time - a.row.time,
    )
    .map((item) => item.row);
}
function age(time: number) {
  if (!time) return "";
  const mins = Math.max(0, Math.floor((Date.now() - time) / 60000));
  if (!mins) return "now";
  return (
    (mins < 60
      ? mins + "m"
      : mins < 1440
        ? Math.floor(mins / 60) + "h"
        : Math.floor(mins / 1440) + "d") + " ago"
  );
}

function destination(path: string) {
  const full = displayPath(path);
  const width = Math.max(8, (process.stdout.columns || 80) - 4);
  if (Bun.stringWidth(full) <= width) return full;
  const chars = Array.from(full);
  let left = "",
    right = "";
  for (const char of chars) {
    if (Bun.stringWidth(left + char) > (width - 1) / 2) break;
    left += char;
  }
  for (const char of chars.reverse()) {
    if (Bun.stringWidth(left + "…" + char + right) > width) break;
    right = char + right;
  }
  return left + "…" + right;
}

export async function pick(
  repo: Repository,
  trees: Tree[],
  multiple: boolean,
  preview: boolean,
  initial: Target[] = [],
  navigate = false,
) {
  const list = rows(repo, trees);
  if (!list.some((row) => row.target))
    throw new Error(
      "No available worktrees. Inspect git worktree list and git worktree prune --dry-run.",
    );
  const selected = new Set(
    initial
      .map((target) => list.find((row) => row.target?.stamp === target.stamp)?.target)
      .filter((t) => t !== undefined),
  );
  let query = "",
    matches = list,
    cursor = 0;
  const noun = multiple ? "worktrees" : "worktree";
  console.log(
    "┌  " + (navigate ? "Change directory" : "Open " + noun) + " · " + visible(basename(repo.main)),
  );
  function hidden() {
    const shown = new Set(matches.map((row) => row.target));
    return [...selected].filter((t) => !shown.has(t)).map((t) => t.name);
  }
  function picker() {
    const prompt = new Prompt<Target[]>(
      {
        validate: (v) => (v?.length ? undefined : "Select at least one available worktree."),
        render() {
          if (this.state === "cancel") return "■  Cancelled";
          if (this.state === "submit") return "◇  " + this.value!.map((t) => t.name).join(", ");
          const lines = [
            "│",
            navigate
              ? "◆  Which worktree would you like to navigate to?"
              : "◆  Which " + noun + " would you like to open?",
            "│  Search  " + visible(query) + "_",
            "│",
          ];
          const path = navigate ? matches[cursor]?.target?.tree.path : undefined;
          const previewPath = path && destination(path);
          const hideTimes = path && previewPath !== displayPath(path);
          const limit = Math.max(
            3,
            Math.min(10, (process.stdout.rows || 24) - (navigate ? 13 : 10)),
          );
          const start = Math.max(
            0,
            Math.min(cursor - Math.floor(limit / 2), matches.length - limit),
          );
          if (!matches.length) lines.push("│  No matching worktrees");
          for (const [i, row] of matches.slice(start, start + limit).entries()) {
            const focus = i + start === cursor && !!row.target;
            const mark = !row.target
              ? "–"
              : multiple
                ? selected.has(row.target)
                  ? "◼"
                  : "◻"
                : focus
                  ? "●"
                  : "○";
            const text =
              (multiple && focus ? "│› " : "│  ") +
              mark +
              " " +
              label(row.tree) +
              (row.badges.length ? "  " + row.badges.join(" · ") : "");
            const ago = hideTimes ? "" : age(row.time);
            const gap =
              Math.min(84, process.stdout.columns || 80) - Bun.stringWidth(text) - ago.length - 1;
            lines.push(
              (focus ? styleText("bold", text) : styleText("dim", text)) +
                (ago && gap >= 2 ? styleText("dim", " ".repeat(gap) + ago) : ""),
            );
          }
          if (previewPath) lines.push("│", "│  " + previewPath, "│");
          if (multiple) lines.push(...selectionSummary(selected.size, hidden()));
          if (this.state === "error") lines.push("│  " + this.error);
          lines.push(
            "└  ↑/↓ to navigate · " +
              (multiple ? "Space to select · " : "") +
              "Enter to " +
              (preview ? "preview" : navigate ? "select" : "open") +
              (navigate ? " · Esc to cancel" : ""),
          );
          return lines.join("\n");
        },
      },
      false,
    );
    prompt.on("key", (char, key) => {
      const current = matches[cursor]?.target;
      if (key.name === "return") prompt.value = multiple ? [...selected] : current ? [current] : [];
      else if (key.name === "up" || key.name === "down") {
        const count = matches.filter((r) => r.target).length;
        if (count) cursor = (cursor + count + (key.name === "up" ? -1 : 1)) % count;
      } else if (multiple && key.name === "space") {
        if (current && !selected.delete(current)) selected.add(current);
      } else {
        if (key.name === "backspace") query = Array.from(query).slice(0, -1).join("");
        else if (key.ctrl && key.name === "u") query = "";
        else if (char && !key.ctrl && !key.meta && !/\p{Cc}/u.test(char)) query += char;
        else return;
        matches = filter(list, query);
        cursor = 0;
      }
    });
    return prompt;
  }
  // Status checks never change the ordering or selection. Limit concurrent Git processes.
  let done = false;
  const queue = list.filter((r) => r.target);
  async function load() {
    while (!done && queue.length) {
      const row = queue.shift()!;
      const badge = await changes(row.target!).catch(() => "Status unavailable");
      if (badge) row.badges.unshift(badge);
      if (!done && badge) process.stdout.emit("resize");
    }
  }
  const loading = Promise.all(Array.from({ length: 4 }, load));
  if (list.length <= 8) await loading;
  try {
    for (;;) {
      const result = answer(await picker().prompt())!;
      const missing = hidden();
      if (
        !multiple ||
        !missing.length ||
        (await confirmHidden(preview ? "preview" : "open", missing))
      )
        return result;
      query = "";
      cursor = 0;
      matches = list;
    }
  } finally {
    done = true;
  }
}
