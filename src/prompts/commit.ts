import * as p from "@clack/prompts";
import {
  description,
  message,
  prepare,
  scope,
  subject,
  warning,
  type Options,
  type Details,
  type Values,
} from "../commit/message";
import { fileLabel, type Selection, type Snapshot } from "../commit/index";
import { ticketId, UsageError } from "../new/naming";
import { interactive, visible } from "../new/output";
import { choose } from "./new";
import { answer, Cancelled, checklist, Declined } from "./navigation";
import { SuggestedTextPrompt } from "./suggested-text";

const cancel = "Cancel";
export async function permission(
  reason: string,
  question: string,
  action: string,
  flag: string,
  dry?: boolean,
) {
  console.error("▲  " + reason);
  if (dry) {
    console.log("│  Approval required · " + action);
    return;
  }
  if (!interactive) throw new Error("Review the risk and supply " + flag + " to proceed.");
  if ((await choose(question, [action, cancel], cancel)) === cancel)
    throw new Declined("Cancelled. No changes made.");
}

async function pick(snapshot: Snapshot, selection: Selection, opts: Options) {
  const files = snapshot.files;
  const values = answer(
    await checklist({
      message: "Which changes would you like to commit?",
      options: files.map((f) => ({
        value: f.path,
        label: fileLabel(f),
        hint: f.staged
          ? f.working
            ? "Partially staged"
            : "Staged"
          : f.working === "?"
            ? "Untracked"
            : f.working === "D"
              ? "Deleted"
              : "Modified",
      })),
      initialValues: [...selection.paths],
      required: !opts.amend,
    }),
  );
  return { paths: new Set(values), expand: false };
}

async function partial(snapshot: Snapshot, selection: Selection, opts: Options) {
  const partial = snapshot.files.filter(
    (f) => f.staged && f.working && selection.paths.has(f.path),
  );
  if (!partial.length) return;
  console.error(
    "▲  Some files are partially staged.\n" + partial.map((f) => "│  " + fileLabel(f)).join("\n"),
  );
  if (!interactive) {
    if (!opts.dryRun) throw new Error("Use --staged or stage the remaining changes explicitly.");
    console.log("│  Decision required · Preview keeps only the staged portions of these files.");
    return;
  }
  const include = "Include the remaining changes";
  const choice = await choose("Which changes should be included for these files?", [
    "Keep only the staged changes",
    include,
    cancel,
  ]);
  if (choice === cancel) throw new Declined("Cancelled. No changes made.");
  selection.expand = choice === include;
}

function check(fn: () => unknown) {
  try {
    fn();
  } catch (e) {
    return (e as Error).message;
  }
}

async function editText(d: Details, settings: Values, suggestion?: string) {
  const prompt = new SuggestedTextPrompt({
    message: "Commit message",
    suggestion,
    initialValue: d.text,
    validate: (value) => check(() => description(value ?? "")),
    preview: (text) => {
      if (!text) return;
      const title = subject({ ...d, text });
      return [title, warning(title, settings)].filter(Boolean).join(" · ");
    },
  });
  d.text = description(answer(await prompt.prompt())!);
}

async function editTicket(d: Details, settings: Values, required = false) {
  const parse = (v: string) =>
    v && v === d.ticket ? d.ticket : ticketId(v, settings.ticketPrefix);
  const value = answer(
    await p.text({
      message: required
        ? "No ticket prefix is configured. Enter the full ticket ID"
        : "Ticket (leave blank to omit)",
      initialValue: required ? "" : d.ticket,
      validate: (v) =>
        required && !v?.trim() ? "Enter a full ticket ID." : check(() => parse(v ?? "")),
    }),
  );
  d.ticket = parse(value ?? "");
}

async function edit(d: Details, settings: Values) {
  const action = await choose("Which detail would you like to edit?", [
    "Commit type",
    "Commit message",
    "Scope",
    "Ticket",
    "Body",
    "Breaking change",
    "Back to review",
  ]);
  switch (action) {
    case "Commit type":
      d.type = await choose("Commit type", settings.commitTypes, d.type);
      break;
    case "Commit message":
      await editText(d, settings);
      break;
    case "Scope": {
      const value = answer(
        await p.text({
          message: "Scope (leave blank to omit)",
          initialValue: d.scope,
          validate: (v) => (v?.trim() ? check(() => scope(v)) : undefined),
        }),
      );
      d.scope = value?.trim() ?? "";
      break;
    }
    case "Ticket":
      await editTicket(d, settings);
      break;
    case "Body": {
      const value = answer(
        await p.text({
          message: "Body (use \\n for line breaks)",
          initialValue: d.body.replaceAll("\n", "\\n"),
        }),
      );
      d.body = (value ?? "").replaceAll("\\n", "\n").trim();
      break;
    }
    case "Breaking change":
      d.breaking =
        (await choose("Mark as a breaking change?", ["Yes", "No"], d.breaking ? "Yes" : "No")) ===
        "Yes";
      break;
  }
  if (!d.type && (d.scope || d.ticket || d.breaking)) {
    d.type = await choose("Choose a commit type to include this detail", settings.commitTypes);
  }
}

function lines(text: string) {
  for (const line of text.split("\n")) console.log("│  " + visible(line));
}

export async function planCommit(
  snapshot: Snapshot,
  branch: string,
  settings: Values,
  args: string[],
  opts: Options,
  previous?: string,
) {
  const { d, needId, suggestion } = prepare(branch, settings, args, opts, previous);
  const initial = message(d);
  const overrides =
    args.length ||
    opts.scope !== undefined ||
    opts.ticket !== undefined ||
    opts.body !== undefined ||
    opts.breaking;
  const result = () =>
    previous !== undefined && !overrides && initial === message(d) ? previous : message(d);
  const files = snapshot.files;
  const staged = files.filter((f) => f.staged);
  if (!files.length && !opts.amend)
    throw new Error("Nothing to commit. Your working tree is clean.");
  if (!staged.length && opts.staged)
    throw new Error("No staged changes. Stage the intended changes first.");
  const needFiles = !opts.all && !staged.length && !opts.amend;
  if (needFiles && !interactive)
    throw new Error("Nothing staged. Stage the intended changes or use --all.");
  const needType = !d.type && (!opts.amend || !!(opts.scope || opts.breaking || opts.ticket));
  const needText = !opts.amend && !args.length;
  const bareAmend = opts.amend && opts.edit !== false && !overrides;
  const review =
    opts.interactive || needFiles || needType || needText || needId || (bareAmend && !opts.dryRun);
  if (!interactive) {
    if (needType)
      throw new UsageError(
        "Supply a commit type. Choose from " + settings.commitTypes.join(", ") + ".",
      );
    if (needId) throw new UsageError("No ticket prefix is configured. Supply a full ticket ID.");
    if (needText || (bareAmend && !opts.dryRun))
      throw new UsageError("Supply a description" + (opts.amend ? " or --no-edit" : "") + ".");
  }
  let selection: Selection = {
    paths: new Set(
      files
        .filter((f) => opts.all || f.staged || (needFiles && f.working !== "?"))
        .map((f) => f.path),
    ),
    expand: false,
  };
  if (review || opts.dryRun) console.log("◇  Branch\n│  " + visible(branch));
  const steps: string[] = [];
  if (needFiles) steps.push("files");
  if (opts.all && staged.some((f) => f.working)) steps.push("partial");
  if (needType) steps.push("type");
  if (needId) steps.push("ticket");
  if (needText) steps.push("text");
  steps.push("review");

  // Clack treats Escape and Ctrl+C as cancellation. Only Escape navigates back.
  let escape = false;
  const key = (data: Buffer | string) => {
    escape = data.toString() === "\x1b";
  };
  const listen = interactive && (review || steps.includes("partial"));
  if (listen) process.stdin.prependListener("data", key);
  let stats = "",
    changes: string[] = [];
  try {
    for (let i = 0; i < steps.length;) {
      const step = steps[i];
      let editing = false;
      try {
        if (step === "files") selection = await pick(snapshot, selection, opts);
        if (step === "partial") await partial(snapshot, selection, opts);
        if (step === "type")
          d.type = await choose("Commit type", settings.commitTypes, d.type || undefined);
        if (step === "ticket") await editTicket(d, settings, true);
        if (step === "text" || step === "review") {
          stats = snapshot.prepare(selection).trim();
          if (step === "review" && (review || opts.dryRun))
            changes = snapshot.summary(!!opts.verbose);
          if (!stats && opts.edit === false)
            throw new Error("No changes to include in the amendment.");
          if (step === "text") {
            console.log("◇  Changes to include\n│  " + stats);
            await editText(d, settings, suggestion);
          } else if (review) {
            console.log(opts.amend ? "◇  Review amendment" : "◇  Review commit");
            lines(result());
            console.log("│\n│  " + (stats || "No file changes"));
            for (const line of changes) console.log("│  " + line);
            const warn = warning(subject(d), settings);
            if (warn) console.error("▲  " + warn);
            const submit = opts.dryRun ? "Show preview" : opts.amend ? "Amend commit" : "Commit";
            const actions = stats || previous !== result() ? [submit] : [];
            if (stats) actions.push("Review changes");
            if (opts.edit !== false) actions.push("Edit commit details");
            if (!opts.staged && files.length) actions.push("Edit file selection");
            actions.push(cancel);
            const choice = await choose("What would you like to do?", actions);
            if (choice === cancel) throw new Declined("Cancelled. No changes made.");
            if (choice === submit) break;
            editing = true;
            if (choice === "Review changes") snapshot.diff(true);
            if (choice === "Edit commit details") {
              const draft = { ...d };
              await edit(draft, settings);
              Object.assign(d, draft);
            }
            if (choice === "Edit file selection") {
              const next = await pick(snapshot, selection, opts);
              await partial(snapshot, next, opts);
              selection = next;
            }
            continue;
          }
        }
        i++;
      } catch (e) {
        if (!(e instanceof Cancelled) || !escape) throw e;
        if (!editing && --i < 0) throw new Declined("Cancelled. No changes made.");
      }
    }
  } finally {
    if (listen) process.stdin.off("data", key);
  }
  const text = result();
  if (!stats && (!opts.amend || text === previous)) throw new Error("No changes to commit.");
  const warn = warning(subject(d), settings);
  if (!review && warn) console.error("▲  " + warn);
  if (opts.dryRun) {
    if (d.type) console.log("│  Type      " + d.type);
    if (d.ticket) console.log("│  Ticket    " + d.ticket);
    console.log(
      "│  Hooks     " +
        (opts.verify === false
          ? "Verification skipped for a real commit"
          : "Enabled for a real commit"),
    );
    console.log("◇  Commit message");
    lines(text);
    console.log("◇  Changes");
    for (const line of changes) console.log("│  " + line);
    console.log("└  " + (stats || "Message only"));
  }
  if (opts.verbose) {
    if (!review && !opts.dryRun) lines(snapshot.summary(true).join("\n"));
    console.log(snapshot.diff(false));
  }
  return { text, selection };
}
