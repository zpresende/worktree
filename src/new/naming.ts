import { leadingTicket } from "../config/tickets";
import type { resolveConfiguration } from "../config/resolve";

export type Values = ReturnType<typeof resolveConfiguration>["values"];
export type Details = { type: string; ticket: string; title: string; base?: string };
export class UsageError extends Error {}

const number = /^\d+$/;
const full = /^[a-z][a-z0-9]*-\d+$/i;
const skip = /^no-(ticket|jira)$/i;

export function parseInputs(args: string[]) {
  const [type, second, third] = args;
  if (
    third === undefined &&
    second !== undefined &&
    !number.test(second) &&
    !full.test(second) &&
    !skip.test(second)
  )
    return { type, ticket: undefined, title: second };
  return { type, ticket: second, title: third };
}

export function targetTicket(input: string, prefix?: string) {
  if (number.test(input.trim()) && !prefix)
    throw new UsageError(
      "No ticket prefix is configured. Supply a full ticket ID such as ACME-123 or an exact branch ref such as refs/heads/" +
        input.trim() +
        ".",
    );
  return ticketId(input, prefix);
}

export function ticketId(input: string, prefix?: string) {
  const value = input.trim();
  if (!value || skip.test(value)) return "";
  if (number.test(value) && !prefix)
    throw new UsageError(
      "No ticket prefix is configured. Enter a full ID such as ACME-123 or use no-ticket.",
    );
  const id = number.test(value) ? `${prefix}-${value}` : value;
  if (!full.test(id))
    throw new UsageError("Enter a ticket number, a full ID such as ACME-123, or no-ticket.");
  return id.toUpperCase();
}

export function branchName({ type, ticket, title }: Details, settings: Values) {
  let text = title.trim();
  // Only strip a whole leading ticket. A different ID is part of the title.
  for (;;) {
    const tag = text.match(/^\[[^\]]+\]\s*/);
    if (tag) {
      text = text.slice(tag[0].length);
      continue;
    }
    if (
      ticket &&
      text.slice(0, ticket.length).toUpperCase() === ticket &&
      !/^[a-z0-9]/i.test(text.slice(ticket.length))
    ) {
      text = text.slice(ticket.length).replace(/^[\s:–—-]+/, "");
      continue;
    }
    break;
  }
  let slug = text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/['‘’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
  if (!slug)
    throw new UsageError(
      "Enter a title containing letters or numbers after removing tags and the ticket ID.",
    );
  const limit = settings.maxSlugLength;
  const shortened = slug.length > limit;
  if (shortened) {
    const cut = slug.lastIndexOf("-", limit);
    slug = slug.slice(0, cut > 0 ? cut : limit);
  }
  const label = ticket || settings.noTicketLabel;
  if (!ticket && label && leadingTicket(label + "-" + slug))
    throw new UsageError(
      "The ticketless label and title form a ticket ID. Change the title or noTicketLabel.",
    );
  return { branch: `${type}/${label ? label + "-" : ""}${slug}`, shortened };
}
