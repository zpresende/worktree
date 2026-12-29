import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { releaseNotes } from "../scripts/release-notes";
import { packageRelease, targets } from "../scripts/release";

let staging: string;
beforeEach(() => {
  staging = mkdtempSync(join(tmpdir(), "worktree release-"));
});
afterEach(() => rmSync(staging, { recursive: true, force: true }));

test("release archives, checksums and Homebrew sources agree for every target", async () => {
  for (const target of targets) writeFileSync(join(staging, "worktree-" + target), target);
  await packageRelease(staging, "1.2.3");
  const release = join(staging, "release");
  const formula = readFileSync(join(staging, "worktree.rb"), "utf8");
  expect(formula).toContain('version "1.2.3"');
  expect(formula).toContain('license "MIT"');
  expect(formula).toContain('eval "$(worktree shell-init zsh)"');
  expect(formula).toContain('eval "$(worktree shell-init bash)"');
  const sums = readFileSync(join(release, "checksums.txt"), "utf8").trim().split("\n");
  expect(sums).toHaveLength(4);
  expect(readdirSync(release)).toHaveLength(5);
  for (const target of ["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]) {
    const file = "worktree-" + target + ".gz";
    const bytes = readFileSync(join(release, file));
    expect(gunzipSync(bytes).toString()).toBe(target);
    const digest = createHash("sha256").update(bytes).digest("hex");
    expect(sums).toContain(digest + "  " + file);
    expect(formula).toContain(
      `url "https://github.com/zpresende/worktree/releases/download/v1.2.3/${file}"\n      sha256 "${digest}"`,
    );
  }
});

test("incomplete builds and invalid versions never generate a formula", async () => {
  await expect(packageRelease(staging, "1.2.3-rc.1")).rejects.toThrow("stable release");
  await expect(packageRelease(staging, "1.2.3")).rejects.toThrow("ENOENT");
  expect(existsSync(join(staging, "worktree.rb"))).toBeFalse();
  expect(existsSync(join(staging, "release/checksums.txt"))).toBeFalse();
});

test("the license travels with the CLI", () => {
  const root = resolve(import.meta.dir, "..");
  const cli = join(root, process.env.TEST_COMPILED === "1" ? "dist/worktree" : "worktree");
  const result = Bun.spawnSync([cli, "--license"], { cwd: staging });
  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toBe(readFileSync(join(root, "LICENSE"), "utf8"));
});

test("release notes select the latest matching section and exclude drafts and older entries", () => {
  const section = "## [1.0.0](https://example.com) · 2026-12-23\n\n### Added\n\n- Ship Worktree.\n";
  const log =
    "## Unreleased\n\n- Future work.\n\n" + section + "\n## [0.8.0](previous)\n\n- Old.\n";
  expect(releaseNotes("v1.0.0", "1.0.0", log)).toBe("### Added\n\n- Ship Worktree.");
  for (const tag of ["1.0.0", "v1.0.1", "v1.0.0-rc.1", "v01.0.0"]) {
    expect(() => releaseNotes(tag, "1.0.0", log)).toThrow("stable release tag");
  }
  expect(() => releaseNotes("v0.8.0", "0.8.0", log)).toThrow("latest changelog entry");
  expect(() => releaseNotes("v1.0.0", "1.0.0", log + section)).toThrow("uniquely");
  expect(() => releaseNotes("v1.0.0", "1.0.0", "## Unreleased\n")).toThrow("uniquely");
  expect(() => releaseNotes("v1.0.0", "1.0.0", "## [1.0.0](link)\n\n### Added\n")).toThrow(
    "Missing release notes",
  );
});
