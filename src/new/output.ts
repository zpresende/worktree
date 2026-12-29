import { styleText } from "node:util";
import { spawn } from "node:child_process";
import { Cancelled } from "../prompts/navigation";
import { displayDirectory } from "../utils/display-path";

export const interactive = !!(process.stdin.isTTY && process.stdout.isTTY);

export function quote(text: string) {
  return "'" + text.replaceAll("'", "'\\''") + "'";
}
export function visible(value: string) {
  return value.replace(/\p{Cc}/gu, (c) =>
    JSON.stringify(c).slice(1, -1) === c ? "?" : JSON.stringify(c).slice(1, -1),
  );
}
function elapsed(start: number) {
  return ((performance.now() - start) / 1000).toFixed(1) + "s";
}

export class Output {
  private start = performance.now();
  constructor(
    readonly pathOnly: boolean,
    readonly verbose: boolean,
  ) {}
  directory(path: string) {
    return this.verbose || this.pathOnly ? path : displayDirectory(path);
  }
  cd(path: string) {
    const directory = this.directory(path);
    // Keep the tilde outside the quotes so the shell expands it.
    if (directory === "~") return "cd ~";
    if (directory.startsWith("~/")) return "cd ~/" + quote(directory.slice(2));
    return "cd " + quote(directory);
  }
  line(message: string) {
    if (!this.pathOnly) console.log(message);
  }
  warn(message: string) {
    console.error(styleText("yellow", "▲") + "  " + message);
  }
  done(message: string) {
    this.line(`└  ${message} in ${elapsed(this.start)}`);
  }
  async step<T>(active: string, task: () => Promise<T>, complete: (value: T) => string) {
    const start = performance.now();
    const columns = process.stdout.columns || 80;
    const frames = ["◐", "◓", "◑", "◒"];
    let i = 0;
    const timer =
      interactive && !this.verbose && !this.pathOnly
        ? setInterval(() => {
            const status = `${frames[i++ % 4]}  ${active}  ${elapsed(start)}`;
            if (Bun.stringWidth(status) < columns)
              process.stdout.write("\r\x1b[K" + styleText("cyan", status));
          }, 100)
        : undefined;
    let result: T;
    try {
      result = await task();
    } finally {
      if (timer) {
        clearInterval(timer);
        process.stdout.write("\r\x1b[K");
      }
    }
    const label = complete(result);
    const duration = elapsed(start);
    const gap = interactive
      ? Math.max(2, columns - Bun.stringWidth(label) - duration.length - 1)
      : 2;
    this.line(label + " ".repeat(gap) + styleText("dim", duration));
    return result;
  }

  async git(
    root: string,
    args: string[],
    active: string,
    done: string,
    env: NodeJS.ProcessEnv = {},
    stdout?: (chunk: string) => void,
  ) {
    return this.step(
      active,
      () =>
        new Promise<void>((ok, fail) => {
          const child = spawn("git", args, {
            cwd: root,
            stdio: ["ignore", "pipe", "pipe"],
            env: {
              ...process.env,
              ...env,
              ...((!interactive || this.pathOnly) && { GIT_TERMINAL_PROMPT: "0" }),
            },
          });
          let output = "";
          const capture = (chunk: Buffer) => {
            if (this.verbose) process.stderr.write(chunk);
            output = (output + chunk.toString()).slice(-8192);
          };
          child.stderr.on("data", capture);
          child.stdout.on("data", capture);
          if (stdout) child.stdout.setEncoding("utf8").on("data", stdout);
          child.on("error", fail);
          child.on("close", (status, signal) => {
            if (signal === "SIGINT" || status === 130) fail(new Cancelled());
            else if (status !== 0) fail(new Error(output.trim() || `Git failed during ${active}.`));
            else ok();
          });
        }),
      () => "◇  " + done,
    );
  }
}
