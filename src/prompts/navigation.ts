import * as p from "@clack/prompts";
import { MultiSelectPrompt } from "@clack/core";
import { styleText } from "node:util";

export class Cancelled extends Error {}
export class Back extends Cancelled {}
export class Declined extends Error {
  constructor(message = "Cancelled.") {
    super(message);
  }
}

export function answer<T>(result: T | typeof p.CANCEL_SYMBOL): T {
  if (p.isCancel(result)) throw new Cancelled();
  return result;
}

// Clack returns the same cancellation symbol for Escape and Ctrl+C. Only
// interpret Escape as Back while the caller can safely revisit a prompt.
export async function navigable<T>(ask: () => Promise<T>): Promise<T> {
  let escape = false;
  const key = (bytes: Buffer | string) => {
    escape = bytes.toString() === "\x1b";
  };
  process.stdin.prependListener("data", key);
  try {
    return await ask();
  } catch (error) {
    if (escape && error instanceof Cancelled) throw new Back();
    throw error;
  } finally {
    process.stdin.off("data", key);
  }
}

export async function checklist<T extends string | number>(options: {
  message: string;
  options: readonly { value: T; label?: string; hint?: string }[];
  initialValues?: readonly T[];
  required: boolean;
}) {
  const prompt = new MultiSelectPrompt({
    ...options,
    validate: (values) =>
      options.required && !values?.length ? "Select at least one option." : undefined,
    render() {
      const title = p.symbol(this.state) + "  " + options.message;
      const label = (item: (typeof options.options)[number]) => item.label ?? String(item.value);
      const selected = this.value ?? [];
      if (this.state === "submit" || this.state === "cancel") {
        const names = this.options.filter((item) => selected.includes(item.value)).map(label);
        return title + "\n│  " + (names.join(", ") || "None");
      }
      const rows = p.limitOptions({
        cursor: this.cursor,
        options: this.options,
        rowPadding: 6,
        columnPadding: 5,
        style: (item, active) => {
          const mark = selected.includes(item.value)
            ? p.S_CHECKBOX_SELECTED
            : p.S_CHECKBOX_INACTIVE;
          const hint = active && item.hint ? " (" + item.hint + ")" : "";
          return styleText(
            active ? "cyan" : "dim",
            (active ? "› " : "  ") + mark + " " + label(item) + hint,
          );
        },
      });
      return [
        title,
        ...rows.map((row) => "│" + row),
        ...(this.state === "error" ? ["│  " + this.error] : []),
        ...p.formatInstructionFooter(process.stdout, p.MULTISELECT_INSTRUCTIONS, true),
      ].join("\n");
    },
  });
  return (await prompt.prompt()) ?? [];
}

export function selectionSummary(count: number, hidden: string[]) {
  const total = "│  " + count + " selected";
  if (!hidden.length) return [total];
  const preview = hidden.slice(0, 3).join(", ");
  return [
    total + " · " + hidden.length + " hidden by search",
    "│  Hidden: " + preview + (hidden.length > 3 ? " …" : ""),
  ];
}

export async function confirmHidden(action: "open" | "sync" | "preview", names: string[]) {
  p.note(names.join("\n"), "Hidden worktrees");
  try {
    return await navigable(async () =>
      answer(
        await p.select({
          message: "Include worktrees hidden by search?",
          options: [
            { value: false, label: "Review selection" },
            {
              value: true,
              label:
                { sync: "Sync", open: "Open", preview: "Preview" }[action] +
                " all selected worktrees",
            },
          ],
          initialValue: false,
        }),
      ),
    );
  } catch (error) {
    if (error instanceof Back) return false;
    throw error;
  }
}
