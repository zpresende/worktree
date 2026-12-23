import { readFileSync } from "node:fs";
import { version } from "../package.json";

export function releaseNotes(tag: string, expected: string, changelog: string) {
  if (!/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(tag) || tag !== "v" + expected)
    throw new Error("Expected stable release tag v" + expected + ", got " + tag);
  const sections = changelog.split(/^## /m).slice(1);
  const releases = sections.filter((section) => section.startsWith("["));
  const matches = releases.filter((section) => section.startsWith("[" + expected + "]("));
  if (matches.length !== 1 || matches[0] !== releases[0])
    throw new Error("The latest changelog entry must uniquely match " + tag);
  const body = matches[0]!.split("\n").slice(1).join("\n").trim();
  if (!/^- \S/m.test(body)) throw new Error("Missing release notes for " + tag);
  return body;
}

if (import.meta.main) {
  const tag = process.argv[2] ?? "v" + version;
  console.log(releaseNotes(tag, version, readFileSync("CHANGELOG.md", "utf8")));
}
