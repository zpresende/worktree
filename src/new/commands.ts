import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { styleText } from "node:util";
import { choose } from "../prompts/new";
import { Cancelled } from "../prompts/navigation";
import { Output, visible } from "./output";

// stdin carries just the next approved step. Redirect it during eval so a
// command cannot consume future instructions or the user's recovery answer.
function session(path: string, verbose: boolean) {
  const marker = randomUUID();
  const script = `
exec 3>&1 2>&1
while IFS= read -r -d '' __worktree_command; do
  eval "$__worktree_command" </dev/null
  builtin printf '\\000${marker}\\0%s\\0%s\\0%s\\0%s\\0' "$?" "$PATH" "$NVM_BIN" "$NVM_INC" >&3
done
`;
  const env = { ...process.env };
  delete env.BASH_ENV;
  const child = spawn("/bin/bash", ["--noprofile", "--norc", "-c", script], {
    cwd: path,
    env,
    detached: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  const stream = child.stdout.setEncoding("utf8")[Symbol.asyncIterator]();
  let interrupted = false;
  function interrupt() {
    if (interrupted) return;
    interrupted = true;
    // A descendant can retain a copy of the output pipe after the shell exits.
    // End the pending read immediately instead of waiting for that process.
    child.stdout.destroy(new Cancelled());
    child.stderr.destroy();
    if (child.pid) {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }
  }
  process.on("SIGINT", interrupt);
  let error = "";
  child.on("error", (e) => {
    error = e.message;
  });
  child.stdin.on("error", (e) => {
    error = e.message;
  });
  child.stderr.on("data", (chunk) => {
    error += chunk;
  });
  const editorEnv = { ...process.env };
  async function run(command: string) {
    child.stdin.write(command + "\0");
    let pending = "",
      output = "";
    function append(text: string) {
      if (verbose) process.stderr.write(text);
      output = (output + text).slice(-65536);
    }
    const delimiter = "\0" + marker + "\0";
    for (;;) {
      const chunk = await stream.next();
      if (interrupted) throw new Cancelled();
      if (chunk.done) {
        append(pending);
        throw new Error(
          `${output}${error}\nThe setup shell exited before the command finished. Run remaining commands manually.`,
        );
      }
      pending += chunk.value;
      const at = pending.indexOf(delimiter);
      if (at < 0) {
        // Keep a possible partial delimiter across chunk boundaries.
        const end = pending.lastIndexOf("\0");
        const split = end >= 0 && pending.length - end < delimiter.length ? end : pending.length;
        append(pending.slice(0, split));
        pending = pending.slice(split);
        continue;
      }
      const fields = pending.slice(at + delimiter.length).split("\0");
      if (fields.length < 5) continue;
      append(pending.slice(0, at));
      const [code, path, nvmBin, nvmInc] = fields;
      if (nvmBin) {
        editorEnv.PATH = path;
        editorEnv.NVM_BIN = nvmBin;
        editorEnv.NVM_INC = nvmInc;
      }
      if (code === "130") throw new Cancelled();
      return { success: code === "0", output, code };
    }
  }
  return {
    run,
    editorEnv,
    close() {
      process.off("SIGINT", interrupt);
      child.stdin.end();
      child.stdout.destroy();
    },
  };
}

const useNode =
  'if ! type nvm >/dev/null 2>&1; then . "${NVM_DIR:-$HOME/.nvm}/nvm.sh" --no-use || false; fi; nvm use';

export async function runCommands(
  path: string,
  commands: string[],
  out: Output,
  ask: boolean,
  sync?: { title: string; prerequisites: number },
) {
  if (!commands.length) return { complete: true, env: process.env };
  const shell = session(path, out.verbose);
  let complete = true;
  try {
    out.line("◇  " + (sync?.title ?? "Post-creation commands"));
    for (const cmd of commands) out.line("│  ○ " + visible(cmd));
    for (const [index, cmd] of commands.entries()) {
      const nvm = cmd === "nvm use";
      let command = nvm ? useNode : cmd;
      const position = `[${index + 1}/${commands.length}] `;
      for (;;) {
        const label = position + visible(command === useNode ? cmd : command);
        const result = await out.step(
          label,
          () => shell.run(command),
          ({ success }) =>
            "│  " + (success ? styleText("green", "✓") : styleText("red", "✗")) + " " + label,
        );
        if (result.success) break;
        if (!out.verbose && result.output) console.error(result.output.trimEnd());
        console.error(
          out.pathOnly
            ? "Command failed: " + visible(command === useNode ? cmd : command)
            : "Command exited with status " + result.code + ".",
        );
        const stop = sync ? "Stop remaining commands" : "Stop setup";
        let decision = stop;
        if (ask) {
          if (
            nvm &&
            existsSync(join(path, ".nvmrc")) &&
            /not (?:yet )?installed|N\/A/i.test(result.output)
          ) {
            decision = await choose(
              "The requested Node version is missing. How would you like to continue?",
              [
                "Install and use this version",
                "Continue with the current version",
                sync ? "Skip installation" : stop,
              ],
              sync ? "Skip installation" : stop,
            );
            if (decision === "Install and use this version") {
              command = "nvm install && nvm use";
              continue;
            }
            if (decision === "Continue with the current version" && sync) break;
            if (decision === "Continue with the current version") decision = "Skip failed command";
          } else {
            out.warn("Retrying may repeat partial changes from this command.");
            decision = await choose(
              "How would you like to continue?",
              ["Retry failed command", "Skip failed command", stop],
              stop,
            );
          }
        }
        if (decision === "Retry failed command") {
          continue;
        }
        complete = false;
        if (
          decision === stop ||
          decision === "Skip installation" ||
          (sync && index < sync.prerequisites)
        ) {
          for (const remaining of commands.slice(index + 1))
            out.line("│  – Skipped " + visible(remaining));
          return { complete, env: shell.editorEnv };
        }
        out.line("│  – Skipped " + visible(cmd));
        break;
      }
    }
    return { complete, env: shell.editorEnv };
  } finally {
    shell.close();
  }
}
