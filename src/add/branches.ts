import { matchesIdentifier } from "../config/tickets";
import * as p from "@clack/prompts";
import { git, type Repository } from "../utils/git";
import { targetTicket, UsageError, type Values } from "../new/naming";
import { visible, type Output } from "../new/output";
import { choose } from "../prompts/new";
import { answer, Declined } from "../prompts/navigation";
import { registrations } from "../remove/inspect";
import { refresh } from "./fetch";

export type Branch = {
  name: string;
  ref: string;
  head: string;
  upstream: string;
  remote?: string;
  time: number;
};
export function branches(repo: Repository) {
  const remotes = git(repo.main, ["remote"])
    .split("\n")
    .filter(Boolean)
    .sort((a, b) => b.length - a.length);
  const remoteOf = (name: string) => remotes.find((r) => name.startsWith(r + "/"));
  const refs = new Map<string, Branch>();
  for (const line of git(repo.main, [
    "for-each-ref",
    "--format=%(refname)%09%(objectname)%09%(upstream)%09%(committerdate:unix)%09%(symref)",
    "refs/heads",
    "refs/remotes",
  ]).split("\n")) {
    const [ref, head, upstream, time, sym] = line.split("\t");
    if (!ref || !head || sym) continue;
    const local = ref.startsWith("refs/heads/");
    const short = ref.replace(/^refs\/(heads|remotes)\//, "");
    const remote = local ? undefined : remoteOf(short);
    if (!local && !remote) continue;
    refs.set(ref, {
      ref,
      name: remote ? short.slice(remote.length + 1) : short,
      head,
      upstream: upstream ?? "",
      remote,
      time: Number(time),
    });
  }
  return { remotes, remoteOf, refs };
}
export type State = ReturnType<typeof branches>;

export async function selectBranch(
  repo: Repository,
  input: string | undefined,
  opts: { remote?: string; dryRun?: boolean },
  values: Values,
  fetch: boolean,
  ask: boolean,
  out: Output,
  state: State,
  selection: "match" | "confirmed" = "match",
) {
  const trees = registrations(repo.main);
  const occupied = (b: Branch) => trees.find((t) => t.branch === b.name);
  const full = input?.startsWith("refs/");
  const local =
    input && !opts.remote ? state.refs.get(full ? input : "refs/heads/" + input) : undefined;
  const named =
    input && !input.startsWith("refs/heads/")
      ? state.remoteOf(input.replace(/^refs\/remotes\//, ""))
      : undefined;
  if (opts.remote && ((named && named !== opts.remote) || input?.startsWith("refs/heads/")))
    throw new UsageError("Target conflicts with --remote.");
  if (!input && !ask)
    throw new UsageError("Supply a branch, ticket or PR outside an interactive terminal.");
  let ticket: string | undefined;
  if (input && /^(?:[a-z][a-z0-9]*-)?\d+$/i.test(input)) {
    if (ask && !values.ticketPrefix && /^\d+$/.test(input))
      input = answer(
        await p.text({
          message: "Enter the full ticket ID",
          validate: (v) =>
            /^[a-z][a-z0-9]*-\d+$/i.test(v ?? "") ? undefined : "Enter a full ticket ID.",
        }),
      );
    ticket = targetTicket(input, values.ticketPrefix);
  }
  const ticketless = !!input && /^no-(ticket|jira)$/i.test(input);
  if (ticketless) {
    if (!values.noTicketLabel) {
      if (!ask)
        throw new UsageError("No ticketless label is configured. Supply an exact branch name.");
      out.warn("No ticketless label is configured. Select a branch.");
      input = undefined;
    } else ticket = values.noTicketLabel.toUpperCase();
  }
  const exact = local && !local.remote && !ticket && input ? local : undefined;
  const upstream =
    exact?.upstream && state.remoteOf(exact.upstream.replace(/^refs\/remotes\//, ""));
  const sources =
    opts.remote || named
      ? [opts.remote ?? named!]
      : exact || input?.startsWith("refs/heads/")
        ? upstream && exact && !occupied(exact)
          ? [upstream]
          : []
        : state.remotes;
  const refreshed = new Map<string, Set<string>>();
  for (const remote of sources) {
    if (fetch && !opts.dryRun) {
      const cached = [...state.refs.values()].some(
        (b) =>
          b.remote === remote &&
          (!input ||
            ticket ||
            b.name === input ||
            remote + "/" + b.name === input ||
            b.ref === input ||
            b.ref === exact?.upstream),
      );
      const report = await refresh(repo.main, remote, out, ask, !!cached);
      if (report) refreshed.set(remote, report);
    } else if (!fetch) out.warn("Using cached refs for " + remote + ". They may be stale.");
  }
  if (refreshed.size) state = branches(repo);
  const all = [...state.refs.values()];
  function gone(b?: Branch) {
    return !!b?.remote && refreshed.has(b.remote) && !refreshed.get(b.remote)!.has(b.ref);
  }
  // Create and open already confirmed a specific full ref. An unrelated local
  // branch tracking that ref can contain its own commits. Never substitute it.
  if (selection === "confirmed") {
    const selected = input && state.refs.get(input);
    if (
      !selected ||
      gone(selected) ||
      selected.remote !== opts.remote ||
      (selected.remote && state.refs.has("refs/heads/" + selected.name))
    )
      throw new Error("The confirmed branch or its destination changed. Run worktree open again.");
    return {
      state,
      selected,
      guided: false,
      repick: undefined,
      sources,
      missing: gone(state.refs.get(selected.upstream)),
    };
  }
  const tracks = new Map<string, Branch[]>();
  for (const branch of all)
    if (!branch.remote && branch.upstream) {
      const group = tracks.get(branch.upstream) ?? [];
      group.push(branch);
      tracks.set(branch.upstream, group);
    }
  const candidates = new Set<Branch>();
  for (const b of all) {
    if (gone(b) || (opts.remote && b.remote !== opts.remote)) continue;
    if (input) {
      if (ticket) {
        if (!matchesIdentifier(b.name, input, ticket, ticketless)) continue;
      } else if (
        full
          ? b.ref !== input
          : named
            ? b.ref !== "refs/remotes/" + input && b.ref !== exact?.ref
            : b.name !== input || (!!exact && !!b.remote)
      )
        continue;
    }
    const tracking = b.remote ? tracks.get(b.ref) : undefined;
    if (tracking) for (const branch of tracking) candidates.add(branch);
    else candidates.add(b);
  }
  const items = [...candidates].sort(
    (a, b) =>
      Number(!!occupied(a)) - Number(!!occupied(b)) ||
      b.time - a.time ||
      a.name.localeCompare(b.name),
  );
  if (!items.length)
    throw new Error(
      "No matching branch" +
        (input ? " for " + visible(input) : "") +
        ". Use worktree new <type> … to create one.",
    );
  const guided = !input || items.length > 1;
  async function pick(previous?: string) {
    let selected = items[0]!;
    if (guided) {
      if (!ask)
        throw new Error(
          "Multiple branches match. Specify a full ref:\n" + items.map((b) => b.ref).join("\n"),
        );
      if (items.every(occupied))
        throw new Error(
          "Already checked out. Open by branch name:\n" +
            items.map((b) => b.name + "  " + visible(out.directory(occupied(b)!.path))).join("\n"),
        );
      const ref = answer(
        await p.autocomplete({
          message: "Which branch would you like to check out?",
          maxItems: 10,
          initialValue:
            previous ??
            (input ? items.find((b) => b.remote === "origin" && !occupied(b))?.ref : undefined),
          options: items.map((b) => {
            const tree = occupied(b);
            const detail = tree
              ? tree.path === repo.root
                ? "Current checkout"
                : visible(out.directory(tree.path))
              : b.remote
                ? "Remote · " + b.remote
                : "Local" +
                  (b.upstream ? " · tracks " + b.upstream.replace(/^refs\/remotes\//, "") : "");
            return { value: b.ref, label: b.name + "  " + detail, disabled: !!tree };
          }),
          filter: (query, option) => {
            const label = (option.label ?? "").toLowerCase();
            let index = -1;
            return [...query.toLowerCase()].every(
              (c) => (index = label.indexOf(c, index + 1)) >= 0,
            );
          },
          validate: (v) => (v ? undefined : "Choose an available branch."),
        }),
      );
      selected = state.refs.get(ref)!;
      if (!selected || occupied(selected)) throw new Error("Select an available branch.");
    }
    const conflict = selected.remote && state.refs.get("refs/heads/" + selected.name);
    if (conflict) {
      out.warn(
        "Local branch " +
          conflict.name +
          " does not track " +
          selected.ref +
          ". Its tracking settings will be preserved.",
      );
      if (
        !ask ||
        opts.dryRun ||
        (await choose("Use the existing local branch?", ["Cancel", "Use local branch"])) ===
          "Cancel"
      ) {
        if (ask && !opts.dryRun) throw new Declined();
        throw new Error("Local branch conflicts with the requested remote.");
      }
      selected = conflict;
    }
    return { selected, missing: gone(state.refs.get(selected.upstream)) };
  }
  return { state, ...(await pick()), guided, sources, repick: guided ? pick : undefined };
}
