import { git } from "../utils/git";
import { UsageError } from "../new/naming";
import { identity } from "../open/history";

export function prNumber(value: string) {
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new UsageError("Supply a positive pull request number.");
  return value;
}

export function prUrl(value: string) {
  if (!value.includes("://")) return;
  const match =
    /^https:\/\/([\w.-]+(?::\d+)?)\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:\/(?:files|commits|checks))?\/?(?:[?#].*)?$/i.exec(
      value,
    );
  if (!match || match.slice(1, 4).some((s) => s === "." || s === ".."))
    throw new UsageError("Supply a valid HTTPS GitHub pull request URL.");
  const number = prNumber(match[4]!);
  const repo = match.slice(1, 4).join("/").toLowerCase();
  return { number, repo, url: "https://" + repo + "/pull/" + number };
}

export function remoteRepo(main: string, remote: string) {
  // Git fetches from the first URL after applying insteadOf rewrites.
  // Reading the last remote.<name>.url can identify a different repository.
  const raw = git(main, ["remote", "get-url", "--", remote]);
  const match =
    /^(?:(?:https|ssh):\/\/(?:[^/@]+@)?([\w.-]+)(?::\d+)?\/|(?:[^/@]+@)?([\w.-]+):)([\w.-]+\/[\w.-]+?)\/?$/i.exec(
      raw,
    );
  if (!match) return;
  const host = raw.startsWith("https://") ? new URL(raw).host : (match[1] ?? match[2]);
  return (host + "/" + match[3]!.replace(/\.git$/i, "")).toLowerCase();
}

export type Review = {
  number: string;
  remote: string;
  url: string;
  head: string;
  source: "internal" | "fork" | "unknown";
};

// Keep the evidence and its exact subject in a single Git config value. A partial
// metadata update or a legacy entry cannot confer trust on another revision.
function evidence(review: Review) {
  return JSON.stringify([review.source, review.head, review.url, review.remote]);
}

// Git moves branch settings on rename. Match the entire subsection, including
// dots and case, so a review keeps its protections under its new name.
export function reviewSettings(main: string) {
  const records = new Map<string, Map<string, string | null>>();
  const config = git(
    main,
    [
      "config",
      "--local",
      "--no-includes",
      "--null",
      "--get-regexp",
      "^branch\\..+\\.worktreepr(number|url|head|remote|source|checkout)$",
    ],
    true,
  );
  for (const entry of config.split("\0")) {
    if (!entry) continue;
    const split = entry.indexOf("\n");
    const key = split < 0 ? entry : entry.slice(0, split);
    const dot = key.lastIndexOf(".");
    const branch = key.slice("branch.".length, dot);
    const field = key.slice(dot + ".worktreepr".length);
    const settings = records.get(branch) ?? new Map<string, string | null>();
    const value = split < 0 ? "" : entry.slice(split + 1);
    // Flag duplicates only on the affected branch, so other rows remain usable.
    settings.set(field, settings.has(field) ? null : value);
    records.set(branch, settings);
  }
  return records;
}

const checkoutId = /^[a-f0-9]{64}$/;

export function recorded(main: string, branch: string, records = reviewSettings(main)) {
  const settings = records.get(branch);
  if (!settings) return;
  if ([...settings.values()].includes(null))
    throw new Error("Duplicate review metadata for " + branch);
  const number = settings.get("number"),
    url = settings.get("url"),
    head = settings.get("head"),
    checkout = settings.get("checkout"),
    remote = settings.get("remote");
  if (
    !number ||
    (checkout !== undefined && !checkoutId.test(checkout ?? "")) ||
    (/^pr\/[1-9]\d*$/.test(branch) && branch !== "pr/" + number) ||
    !head ||
    !/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(head) ||
    !remote ||
    !url ||
    prUrl(url)?.number !== number ||
    prUrl(url)?.url !== url ||
    git(main, ["rev-parse", "--verify", "-q", head + "^{commit}"], true) !== head
  )
    throw new Error(
      "Incomplete or inconsistent review metadata for " + branch + ". Inspect local Git settings.",
    );
  const review: Review = { number, url, head, remote, source: "unknown" };
  for (const source of ["internal", "fork"] as const)
    if (settings.get("source") === evidence({ ...review, source })) review.source = source;
  return review;
}

// A branch name disappears from Git's worktree list when HEAD is detached.
// Keep the registration with the branch metadata so a rename carries it along.
export function bindReview(main: string, branch: string, path: string) {
  git(main, ["config", "--local", "branch." + branch + ".worktreePrCheckout", identity(path)]);
}

export function detachedReview(
  main: string,
  checkout: string,
  head: string,
  records = reviewSettings(main),
) {
  const entries = [...records];
  const bound = entries.filter(([, fields]) => fields.get("checkout") === checkout);
  // Older reviews have no checkout ID. A matching revision can require a
  // warning, but cannot establish that this checkout is trusted.
  const matches = bound.length
    ? bound
    : entries.filter(
        ([, fields]) =>
          !checkoutId.test(fields.get("checkout") ?? "") && fields.get("head") === head,
      );
  if (matches.length > 1)
    throw new Error("Ambiguous detached PR review. Inspect local Git settings.");
  if (!matches.length) return;
  const review = recorded(main, matches[0]![0], records);
  if (review && !bound.length && review.source === "internal") review.source = "unknown";
  return review;
}

export function saveReview(main: string, branch: string, path: string, review: Review) {
  bindReview(main, branch, path);
  for (const [key, value] of Object.entries({ ...review, source: evidence(review) }))
    git(main, ["config", "--local", "branch." + branch + ".worktreePr" + key, value]);
}

// A review may be renamed or kept without its checkout. Resolve ownership before
// fetching, offering creation, or selecting anything for removal.
export function resolveReview(
  main: string,
  number: string,
  url?: string,
  records = reviewSettings(main),
) {
  const candidates = [...records].filter(
    ([branch, fields]) =>
      branch === "pr/" + number ||
      fields.get("number") === number ||
      fields.get("url")?.endsWith("/pull/" + number),
  );
  if (candidates.length > 1)
    throw new Error("Multiple branches claim PR #" + number + ". Inspect local Git settings.");
  const branch = candidates[0]?.[0] ?? "pr/" + number;
  const review = recorded(main, branch, records);
  if (
    review &&
    (review.number !== number ||
      (url && review.url !== url) ||
      remoteRepo(main, review.remote) !== prUrl(review.url)?.repo)
  )
    throw new Error(
      "The recorded PR repository does not match the request or remote. Inspect local Git settings.",
    );
  return { branch, review };
}
