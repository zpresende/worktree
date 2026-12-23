import { leadingTicket } from "../config/tickets";
import type { loadConfiguration } from "../config/resolve";
import { ticketId, UsageError } from "../new/naming";

export type Values = ReturnType<typeof loadConfiguration>["settings"];

export type Options = {
  all?: boolean;
  staged?: boolean;
  interactive?: boolean;
  scope?: string;
  ticket?: string | false;
  body?: string;
  breaking?: boolean;
  amend?: boolean;
  edit?: boolean;
  verify?: boolean;
  allowBaseCommit?: boolean;
  allowPublishedAmend?: boolean;
  dryRun?: boolean;
  verbose?: boolean;
};

export function description(value: string) {
  if (!value.trim() || /[\r\n]/.test(value))
    throw new UsageError(
      "Enter a nonempty single-line description. Use --body for additional paragraphs.",
    );
  return value.trim();
}

export function scope(value: string) {
  if (!value.trim() || /[()\p{Cc}]/u.test(value))
    throw new UsageError("Enter a scope without parentheses or control characters.");
  return value.trim();
}

function identifier(text: string, settings: Values) {
  const lower = text.toLowerCase();
  const label = [settings.noTicketLabel?.toLowerCase(), "no-ticket", "no-jira"].find(
    (s) => s && (lower === s || lower.startsWith(s + "-")),
  );
  return leadingTicket(text) || label || "";
}

export function branchDetails(branch: string, settings: Values) {
  const slash = branch.indexOf("/");
  const prefix = slash < 0 ? "" : branch.slice(0, slash);
  const rest = branch.slice(slash + 1);
  const type = Object.hasOwn(settings.commitTypeMap, prefix)
    ? settings.commitTypeMap[prefix]!
    : prefix;
  const ticket = identifier(rest, settings);
  const slug = rest.slice(ticket ? ticket.length + 1 : 0).replaceAll("-", " ");
  return { type: settings.commitTypes.includes(type) ? type : "", ticket, slug };
}

export type Details = {
  type: string;
  ticket: string;
  scope: string;
  breaking: boolean;
  text: string;
  body: string;
  trailers: string;
  position: Values["commitTicketPosition"];
};

function previousDetails(message: string, settings: Values): Details {
  const [subject = "", ...lines] = message.split("\n");
  const match = subject.match(/^([\w-]+)(?:\(([^()]+)\))?(!)?: (.+)$/);
  const rest = lines.join("\n").replace(/^\n/, "");
  const trailers =
    rest.match(
      /(?:^|\n\n)((?:(?:[\w-]+|BREAKING CHANGE):[^\n]*(?:\n[ \t][^\n]*)*(?:\n|$))+)$/,
    )?.[1] ?? "";
  const details: Details = {
    type: match?.[1] ?? "",
    scope: match?.[2] ?? "",
    breaking: !!match?.[3],
    text: match?.[4] ?? subject,
    position: settings.commitTicketPosition,
    ticket: "",
    body: rest.slice(0, rest.length - trailers.length).trimEnd(),
    trailers,
  };
  if (!match) return details;
  const whole = (s: string) => s && identifier(s, settings).length === s.length;
  const suffix = details.text.match(/ \(([^()]+)\)$/);
  const first = details.text.split(" ")[0]!;
  if (whole(details.scope)) {
    details.ticket = details.scope;
    details.scope = "";
    details.position = "scope";
  } else if (suffix && whole(suffix[1]!)) {
    details.ticket = suffix[1]!;
    details.text = details.text.slice(0, suffix.index);
    details.position = "suffix";
  } else if (whole(first) && details.text.length > first.length) {
    details.ticket = first;
    details.text = details.text.slice(first.length + 1);
    details.position = "prefix";
  }
  return details;
}

export function prepare(
  branch: string,
  settings: Values,
  args: string[],
  opts: Options,
  previous?: string,
) {
  const inferred = branchDetails(branch, settings);
  const explicit = args.length === 2 ? args[0] : undefined;
  const d: Details =
    previous !== undefined
      ? previousDetails(previous, settings)
      : {
          ...inferred,
          scope: "",
          breaking: false,
          position: settings.commitTicketPosition,
          text: "",
          body: "",
          trailers: "",
        };
  if (explicit !== undefined) {
    if (!settings.commitTypes.includes(explicit))
      throw new UsageError(
        "Unknown commit type. Choose from " + settings.commitTypes.join(", ") + ".",
      );
    d.type = explicit;
  }
  if (args.length) d.text = description(args.at(-1)!);
  if (opts.scope !== undefined) d.scope = scope(opts.scope);
  const needId = !!(opts.ticket && /^\d+$/.test(opts.ticket) && !settings.ticketPrefix);
  if (opts.ticket !== undefined && !needId) {
    if (opts.ticket !== false && !opts.ticket.trim())
      throw new UsageError("Supply a ticket ID or use --no-ticket.");
    d.ticket = opts.ticket === false ? "" : ticketId(opts.ticket, settings.ticketPrefix);
    d.position = settings.commitTicketPosition;
  }
  if (opts.breaking) d.breaking = true;
  if (opts.body !== undefined) d.body = opts.body.trim();
  return { d, needId, suggestion: previous === undefined ? inferred.slug : "" };
}

export function subject(d: Details) {
  if (!d.type) return d.text;
  const scope = d.scope || (d.position === "scope" ? d.ticket : "");
  const show = d.ticket && d.ticket !== scope;
  const prefix = show && d.position === "prefix" ? d.ticket + " " : "";
  const suffix = show && !prefix ? " (" + d.ticket + ")" : "";
  return (
    d.type +
    (scope ? "(" + scope + ")" : "") +
    (d.breaking ? "!" : "") +
    ": " +
    prefix +
    d.text +
    suffix
  );
}

export function message(d: Details) {
  return [subject(d), d.body, d.trailers].filter(Boolean).join("\n\n");
}

export function warning(title: string, settings: Values) {
  const limit = settings.maxCommitSubjectLength;
  const count = Array.from(title).length;
  return limit && count > limit
    ? `Subject is ${count} characters (recommended maximum ${limit}).`
    : "";
}
