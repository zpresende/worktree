import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

export const locks = {
  "pnpm-lock.yaml": "pnpm",
  "package-lock.json": "npm",
  "npm-shrinkwrap.json": "npm",
  "yarn.lock": "yarn",
  "bun.lock": "bun",
  "bun.lockb": "bun",
};

const manifest = z.object({
  packageManager: z.string().optional().catch(undefined),
  scripts: z.object({ setup: z.string().optional() }).optional().catch(undefined),
});

export function detectCommands(root: string) {
  const has = (name: string) => statSync(join(root, name), { throwIfNoEntry: false })?.isFile();
  const options: { value: string; hint: string }[] = [];
  if (has(".nvmrc")) options.push({ value: "nvm use", hint: ".nvmrc" });

  const found = new Map<string, string>();
  for (const [file, manager] of Object.entries(locks)) {
    if (has(file)) found.set(manager, file);
  }
  let pkg: z.infer<typeof manifest> = {};
  if (has("package.json")) {
    try {
      pkg = manifest.parse(JSON.parse(readFileSync(join(root, "package.json"), "utf8")));
    } catch {
      console.warn("Could not read package.json. Using lockfiles for detection.");
    }
  }
  const declared = pkg.packageManager?.split("@")[0];
  if (declared && !Object.values(locks).includes(declared)) {
    console.warn("Unknown package manager. Add commands manually in the editor.");
    return options;
  }
  if (!declared && found.size > 1) {
    console.warn("Multiple package managers detected. Add commands manually in the editor.");
    return options;
  }
  const manager = declared || found.keys().next().value || "npm";
  if (declared || found.has(manager)) {
    options.push({
      value: manager === "npm" && found.has("npm") ? "npm ci" : manager + " install",
      hint: found.get(manager) ?? "package.json → packageManager",
    });
  }
  if (pkg.scripts?.setup?.trim()) {
    options.push({ value: manager + " run setup", hint: "package.json → scripts.setup" });
  }
  return options;
}
