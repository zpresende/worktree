import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { packageManager, version as cliVersion } from "../package.json";
import { packageRelease, targets, type Target } from "./release";

// SHA-512 digests of the published @oven/bun-* npm archives, in base64.
const version = "1.4.3";
const runtimes = {
  "darwin-arm64":
    "u2wAM9RzqyF4baO5oFVhcFUVWO1CCMLG6yC5/aPWCYGZPfL5ULMbeHt+0/3I0h3yaPx1m+PKSANO/61jPtDZcQ==",
  "darwin-x64":
    "wRGeciWOyKyG/BfTHq4CAyqoOfuzj5UJkKA8FlJETW2yhtDh+Ba3EgPnsVclFyzIw7E0HJxpsonoj17g3HPK/Q==",
  "linux-arm64":
    "ylogDFxDD+aRKO0TJauwDzCWM+rULvc85gRNZQ9CnY6rm2BU4GC2XUDi20bh67CIuB4Wt/0PL1xpsJ2hqplMww==",
  "linux-x64":
    "RArgnpjeXjaGzjp5h7Rs89cUYJutO8IyqR3itE8OBaBzEt8KNm2jp/YozxBHq4eFovwrQLryeSwTAcmiT+zcoA==",
} satisfies Record<Target, string>;
const host = `${process.platform}-${process.arch}` as Target;
const release = process.argv.includes("--release");
if (packageManager !== "bun@" + version || Bun.version !== version)
  throw new Error(
    "Build with Bun " + version + " and update runtime pins together with packageManager.",
  );
if (!Object.hasOwn(runtimes, host)) throw new Error("Unsupported platform: " + host);
if (release && process.platform !== "darwin")
  throw new Error("Build the release on macOS to sign and verify both macOS binaries.");

const root = resolve(import.meta.dir, "..");
const dist = join(root, "dist");
const cache = join(dist, ".runtimes");
mkdirSync(cache, { recursive: true });
const scratch = mkdtempSync(join(dist, ".build-"));

function run(...args: string[]) {
  const result = Bun.spawnSync(args, { cwd: scratch, stderr: "inherit" });
  if (!result.success) throw new Error(args[0] + " failed");
  return result.stdout.toString();
}

async function runtime(target: Target) {
  const name = "bun-" + target.replace("arm64", "aarch64");
  const archive = name + "-" + version + ".tgz";
  const path = join(cache, archive);
  const file = Bun.file(path);
  const cached = await file.exists();
  const data = cached
    ? await file.arrayBuffer()
    : await fetch(`https://registry.npmjs.org/@oven/${name}/-/${archive}`).then((response) => {
        if (!response.ok)
          throw new Error("Could not download " + archive + " (HTTP " + response.status + ")");
        return response.arrayBuffer();
      });
  if (new Bun.CryptoHasher("sha512").update(data).digest("base64") !== runtimes[target])
    throw new Error(
      "Runtime verification failed for " + archive + ". Clear dist/.runtimes and retry.",
    );
  const tmp = join(scratch, archive);
  writeFileSync(tmp, new Uint8Array(data));
  run("tar", "-xzf", tmp, "package/bin/bun");
  if (!cached) renameSync(tmp, path);
  return join(scratch, "package/bin/bun");
}

async function build(target: Target) {
  const output = release ? "worktree-" + target : "worktree";
  console.log("Building " + target);
  const executable = await runtime(target);
  run(
    process.execPath,
    "build",
    join(root, "src/cli.ts"),
    "--compile",
    "--target=bun-" + target,
    "--compile-executable-path=" + executable,
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    "--outfile",
    output,
  );
  const arm = target.endsWith("arm64");
  if (target.startsWith("darwin")) {
    run("codesign", "--force", "--sign", "-", output);
    run("codesign", "--verify", "--strict", output);
    const info = run("otool", "-l", output);
    if (
      run("lipo", "-archs", output).trim() !== (arm ? "arm64" : "x86_64") ||
      !/\bminos\s+13\.0(?:\.0)?\s/.test(info)
    )
      throw new Error("Unexpected architecture or macOS deployment target for " + output);
  } else {
    const bytes = await Bun.file(join(scratch, output)).bytes();
    const loader = arm ? "/lib/ld-linux-aarch64.so.1" : "/lib64/ld-linux-x86-64.so.2";
    if (
      !Buffer.from(bytes.subarray(0, 6)).equals(Buffer.from("\x7fELF\x02\x01")) ||
      new DataView(bytes.buffer, bytes.byteOffset).getUint16(18, true) !== (arm ? 183 : 62) ||
      !Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).includes(loader + "\0")
    )
      throw new Error("Unexpected ELF architecture or glibc loader for " + output);
  }
  return output;
}

try {
  const outputs: string[] = [];
  for (const target of release ? targets : [host]) outputs.push(await build(target));
  if (release) {
    if (run(join(scratch, "worktree-" + host), "--version").trim() !== cliVersion)
      throw new Error("Release binary version does not match package.json");
    console.log("Packaging Worktree " + cliVersion);
    outputs.push(...(await packageRelease(scratch, cliVersion)));
    mkdirSync(join(dist, "release"), { recursive: true });
  }
  for (const output of outputs) renameSync(join(scratch, output), join(dist, output));
} finally {
  rmSync(scratch, { recursive: true, force: true });
}
