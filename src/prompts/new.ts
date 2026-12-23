import * as p from "@clack/prompts";
import {
  branchName,
  parseInputs,
  ticketId,
  UsageError,
  type Details,
  type Values,
} from "../new/naming";
import { visible } from "../new/output";
import { answer } from "./setup";
import { SuggestedTextPrompt } from "./suggested-text";

export async function choose(message: string, labels: string[], initialValue?: string) {
  return answer(
    await p.select({ message, initialValue, options: labels.map((value) => ({ value })) }),
  );
}

function check(validate: () => unknown) {
  try {
    validate();
  } catch (error) {
    return (error as Error).message;
  }
}

async function ticketPrompt(settings: Values, initialValue = "", required = false) {
  const expand = (value: string) => ticketId(value, settings.ticketPrefix);
  const prompt = new SuggestedTextPrompt({
    message: required
      ? "No ticket prefix is configured. Enter the full ticket ID or no-ticket"
      : settings.ticketPrefix
        ? "Ticket number or ID (optional)"
        : "Ticket ID (optional)",
    initialValue,
    placeholder: required ? "ACME-123" : "Skip",
    validate: (value) =>
      required && !value?.trim()
        ? "Enter a full ticket ID or no-ticket."
        : check(() => expand(value ?? "")),
    preview: (value) =>
      check(() => expand(value)) ?? (expand(value) || settings.noTicketLabel || undefined),
  });
  return expand(answer(await prompt.prompt()) ?? "");
}

async function titlePrompt(details: Details, settings: Values) {
  const name = (title: string) => branchName({ ...details, title }, settings);
  const prompt = new SuggestedTextPrompt({
    message: "Branch title",
    initialValue: details.title,
    validate: (value) => check(() => name(value ?? "")),
    preview: (value) => {
      if (!value || check(() => name(value))) return;
      const { branch, shortened } = name(value);
      return branch + (shortened ? ` (shortened to fit ${settings.maxSlugLength} characters)` : "");
    },
  });
  return answer(await prompt.prompt())!.trim();
}

const typePrompt = "Which type of branch would you like to create?";
export async function collect(
  args: string[],
  settings: Values,
  interactive: boolean,
  base?: string,
) {
  const input = parseInputs(args);
  if (
    (input.type !== undefined && !settings.branchTypes.includes(input.type)) ||
    (!input.type && !interactive)
  )
    throw new UsageError(
      `${input.type ? "Unknown branch type " + input.type : "A branch type is required"}. Choose from ${settings.branchTypes.join(", ")}.`,
    );
  const type = input.type ?? (await choose(typePrompt, settings.branchTypes));
  const askTicket =
    input.ticket === undefined && (input.title === undefined || !!settings.ticketPrefix);
  if (!interactive && input.title === undefined)
    throw new UsageError("A branch title is required. Quote titles containing spaces.");
  if (!interactive && askTicket)
    throw new UsageError("Supply a ticket number, full ID or no-ticket.");
  const needId = interactive && !settings.ticketPrefix && /^\d+$/.test(input.ticket ?? "");
  const ticket =
    askTicket || needId
      ? await ticketPrompt(settings, undefined, needId)
      : ticketId(input.ticket ?? "", settings.ticketPrefix);
  const details: Details = { type, ticket, title: input.title ?? "", base };
  if (input.title === undefined) details.title = await titlePrompt(details, settings);
  return { details, review: askTicket || needId || input.title === undefined };
}

export async function review(
  details: Details,
  settings: Values,
  description: string,
  bases: string[],
  current: string,
) {
  p.note(description, "Review your worktree");
  const action = await choose("Create this worktree?", ["Create", "Edit details", "Cancel"]);
  if (action === "Cancel") throw new Error("Cancelled.");
  if (action === "Create") return true;
  const field = await choose("What would you like to edit?", [
    "Branch type",
    "Ticket",
    "Branch title",
    "Base branch",
    "Back to review",
  ]);
  if (field === "Branch type")
    details.type = await choose(typePrompt, settings.branchTypes, details.type);
  if (field === "Ticket") details.ticket = await ticketPrompt(settings, details.ticket);
  if (field === "Branch title") details.title = await titlePrompt(details, settings);
  if (field === "Base branch")
    details.base = await choose(
      "Which base branch should this worktree use?",
      [...new Set([current, ...bases, "HEAD"])],
      current,
    );
  return false;
}

export function commandList(commands: string[]) {
  return commands.map((cmd, i) => `${i + 1}. ${visible(cmd)}`).join("\n");
}

export async function selectCommands(commands: string[], external = false, editor?: string) {
  const options = commands.map((cmd, value) => ({ value, label: visible(cmd) }));
  if (editor) options.push({ value: commands.length, label: "Open in " + editor });
  const selected = answer(
    await p.multiselect({
      message: external ? "Which actions would you like to allow?" : "Which commands should run?",
      options,
      initialValues: external ? [] : options.map((o) => o.value),
      required: false,
    }),
  );
  return {
    commands: commands.filter((_, i) => selected.includes(i)),
    open: selected.includes(commands.length),
  };
}

export async function approve(commands: string[], remember?: () => void, updating = false) {
  p.note(commandList(commands), updating ? "Dependency installation" : "Post-creation commands");
  const decision = await choose(
    updating ? "Run these commands after updating?" : "Run these commands in the new worktree?",
    [
      "Run once",
      ...(remember ? ["Always trust these commands for this project"] : []),
      "Choose commands…",
      "Skip setup",
      "Cancel",
    ],
  );
  if (decision === "Cancel") throw new Error("Cancelled.");
  if (decision === "Skip setup") return [];
  if (decision === "Choose commands…") return (await selectCommands(commands)).commands;
  if (decision === "Always trust these commands for this project") remember?.();
  return commands;
}
