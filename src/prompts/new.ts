import { Back, Declined, answer, checklist, navigable } from "./navigation";
import type { Wizard } from "./wizard";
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
  wizard: Wizard,
  args: string[],
  settings: Values,
  interactive: boolean,
  base?: string,
  draft?: Details,
) {
  const input = parseInputs(args);
  if (
    (input.type !== undefined && !settings.branchTypes.includes(input.type)) ||
    (!input.type && !interactive)
  )
    throw new UsageError(
      `${input.type ? "Unknown branch type " + input.type : "A branch type is required"}. Choose from ${settings.branchTypes.join(", ")}.`,
    );
  const type =
    input.type !== undefined
      ? (draft?.type ?? input.type)
      : await wizard.ask<string>("type", (previous) =>
          choose(typePrompt, settings.branchTypes, previous),
        );
  const askTicket =
    input.ticket === undefined && (input.title === undefined || !!settings.ticketPrefix);
  if (!interactive && input.title === undefined)
    throw new UsageError("A branch title is required. Quote titles containing spaces.");
  if (!interactive && askTicket)
    throw new UsageError("Supply a ticket number, full ID or no-ticket.");
  const needId = interactive && !settings.ticketPrefix && /^\d+$/.test(input.ticket ?? "");
  const ticket =
    askTicket || needId
      ? await wizard.ask<string>("ticket", (previous) => ticketPrompt(settings, previous, needId))
      : (draft?.ticket ?? ticketId(input.ticket ?? "", settings.ticketPrefix));
  const details: Details = {
    type,
    ticket,
    title: draft?.title ?? input.title ?? "",
    base: draft?.base ?? base,
  };
  if (input.title === undefined)
    details.title = await wizard.ask<string>("title", (previous) =>
      titlePrompt({ ...details, title: previous ?? "" }, settings),
    );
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
  const action = await navigable(() =>
    choose("Create this worktree?", ["Create", "Edit details", "Cancel"]),
  );
  if (action === "Cancel") throw new Declined();
  if (action === "Create") return true;
  await editDetails(details, settings, bases, current);
  return false;
}

export async function editDetails(
  details: Details,
  settings: Values,
  bases: string[],
  current: string,
) {
  for (;;) {
    let field: string | undefined;
    try {
      field = await navigable(() =>
        choose("What would you like to edit?", [
          "Branch type",
          "Ticket",
          "Branch title",
          "Base branch",
          "Back to review",
        ]),
      );
      const draft = { ...details };
      await navigable(async () => {
        if (field === "Branch type")
          draft.type = await choose(typePrompt, settings.branchTypes, draft.type);
        if (field === "Ticket") {
          draft.ticket = await ticketPrompt(settings, draft.ticket);
          if (check(() => branchName(draft, settings))) {
            p.log.info("Edit the title to use it with this ticket.");
            draft.title = await titlePrompt(draft, settings);
          }
        }
        if (field === "Branch title") draft.title = await titlePrompt(draft, settings);
        if (field === "Base branch")
          draft.base = await choose(
            "Which base branch should this worktree use?",
            [...new Set([current, ...bases, "HEAD"])],
            current,
          );
      });
      Object.assign(details, draft);
      return;
    } catch (error) {
      if (!(error instanceof Back)) throw error;
      if (!field) return;
    }
  }
}

export function commandList(commands: string[]) {
  return commands.map((cmd, i) => `${i + 1}. ${visible(cmd)}`).join("\n");
}

export async function selectCommands(commands: string[], external = false, editor?: string) {
  const options = commands.map((cmd, value) => ({ value, label: visible(cmd) }));
  if (editor) options.push({ value: commands.length, label: "Open in " + editor });
  const selected = answer(
    await checklist({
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

export async function approve(
  commands: string[],
  remember?: () => void,
  updating = false,
  trusted = false,
) {
  p.note(commandList(commands), updating ? "Dependency installation" : "Post-creation commands");
  const skip = updating ? "Skip installation" : "Skip commands";
  for (;;) {
    const decision = await choose(
      updating ? "Run these commands after updating?" : "Run these commands in the new worktree?",
      [
        "Run once",
        ...(remember ? ["Always trust these commands for this project"] : []),
        "Choose commands…",
        skip,
        "Cancel",
      ],
      trusted ? "Run once" : skip,
    );
    if (decision === "Cancel") throw new Declined();
    if (decision === skip) return [];
    if (decision === "Choose commands…") {
      try {
        return (await navigable(() => selectCommands(commands))).commands;
      } catch (error) {
        if (error instanceof Back) continue;
        throw error;
      }
    }
    if (decision === "Always trust these commands for this project") remember?.();
    return commands;
  }
}
