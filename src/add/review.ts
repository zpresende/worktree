import { git } from "../utils/git";
import { UsageError } from "../new/naming";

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

export type Review = { number: string; remote: string; url: string; head: string };
export function recorded(main: string, branch: string) {
  if (!/^pr\/[1-9]\d*$/.test(branch)) return;
  const prefix = "branch." + branch + ".worktreepr";
  const settings = new Map<string, string>();
  for (const item of git(main, ["config", "--local", "--no-includes", "--null", "--list"]).split(
    "\0",
  )) {
    if (!item.startsWith(prefix)) continue;
    const key = item.slice(prefix.length, item.indexOf("\n"));
    if (settings.has(key)) throw new Error("Duplicate review metadata for " + branch);
    settings.set(key, item.slice(item.indexOf("\n") + 1));
  }
  if (!settings.size) return;
  const number = settings.get("number"),
    url = settings.get("url"),
    head = settings.get("head"),
    remote = settings.get("remote");
  if (
    !number ||
    branch !== "pr/" + number ||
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
  return { number, url, head, remote };
}

export function saveReview(main: string, branch: string, review: Review) {
  for (const [key, value] of Object.entries(review))
    git(main, ["config", "--local", "branch." + branch + ".worktreePr" + key, value]);
}
