import { spawn } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { err, ok, type Result } from "neverthrow";

export interface Interpreter {
  command: string;
  args: string[];
  extension: string;
  input?: "file" | "evcxr";
}
export interface ExecutionResult {
  stdout: string;
  stderr: string;
  exit_code: number | null;
  timed_out: boolean;
}
type ExecutionRequest = {
  lang: string;
  code: string;
  timeout_ms?: number;
  interpreters?: Record<string, Interpreter>;
};
const javascript = { command: "node", args: [], extension: ".mjs" };
const typescript = { command: "node", args: [], extension: ".ts" };
const python = { command: "python3", args: [], extension: ".py" };
const rust: Interpreter = {
  command: "evcxr",
  args: ["--disable-readline"],
  extension: ".rs",
  input: "evcxr",
};
const bash = { command: "bash", args: [], extension: ".bash" };
const sh = { command: "sh", args: [], extension: ".sh" };
const fish = { command: "fish", args: [], extension: ".fish" };
const zsh = { command: "zsh", args: [], extension: ".zsh" };
const lua = { command: "lua", args: [], extension: ".lua" };
const ruby = { command: "ruby", args: [], extension: ".rb" };
const perl = { command: "perl", args: [], extension: ".pl" };
const php = { command: "php", args: [], extension: ".php" };
const r = { command: "Rscript", args: [], extension: ".R" };
const julia = { command: "julia", args: [], extension: ".jl" };
const go = { command: "go", args: ["run"], extension: ".go" };
const java = { command: "java", args: [], extension: ".java" };
const powershell = { command: "pwsh", args: ["-File"], extension: ".ps1" };
const interpreters: Record<string, Interpreter> = {
  js: javascript,
  mjs: javascript,
  javascript,
  node: javascript,
  ts: typescript,
  typescript,
  py: python,
  python,
  python3: python,
  rs: rust,
  rust,
  bash,
  sh,
  shell: sh,
  shellscript: sh,
  posix: sh,
  "posix-shell": sh,
  fish,
  zsh,
  lua,
  rb: ruby,
  ruby,
  pl: perl,
  perl,
  php,
  r,
  julia,
  jl: julia,
  go,
  golang: go,
  java,
  powershell,
  ps1: powershell,
  pwsh: powershell,
};
export function interpreterFor(
  lang: string, overrides: Record<string, Interpreter> = {},
): Interpreter | undefined {
  const key = lang.trim().toLowerCase();
  return overrides[key] ?? interpreters[key];
}

function normalizeEvcxrOutput(stdout: string, stderr: string, timedOut: boolean) {
  let cleanStdout = stripVTControlCharacters(stdout);
  const firstPrompt = cleanStdout.indexOf(">> ");
  if (firstPrompt !== -1) cleanStdout = cleanStdout.slice(firstPrompt + 3);
  if (!timedOut && cleanStdout.endsWith(">> ")) cleanStdout = cleanStdout.slice(0, -3);
  return { stdout: cleanStdout, stderr: stripVTControlCharacters(stderr) };
}

/**
 * Runs a code block in a temporary file and captures its output.
 *
 * @param request Language, source, and optional timeout/interpreter overrides.
 * @returns The process output, or an error when no interpreter could be started.
 * @throws If the temporary script cannot be created or written.
 */
export async function executeCode(request: ExecutionRequest): Promise<Result<ExecutionResult, string>> {
  const interpreter = interpreterFor(request.lang, request.interpreters);
  if (!interpreter) return err(`No interpreter for language "${request.lang}"`);
  const directory = await mkdtemp(join(tmpdir(), "markdown-org-mode-"));
  try {
    const script = join(directory, `block${interpreter.extension}`);
    await writeFile(script, request.code, "utf8");
    return await new Promise((resolve) => {
      const usesStdin = interpreter.input === "evcxr";
      const child = spawn(interpreter.command, usesStdin ? interpreter.args : [...interpreter.args, script], {
        cwd: directory,
        stdio: [usesStdin ? "pipe" : "ignore", "pipe", "pipe"],
      });
      let stdout = "";
      let stderr = "";
      let timed_out = false;
      const timer = setTimeout(() => {
        timed_out = true;
        child.kill("SIGKILL");
      }, request.timeout_ms ?? 10_000);
      child.stdout!.on("data", (chunk: Buffer) => (stdout += chunk.toString("utf8")));
      child.stderr!.on("data", (chunk: Buffer) => (stderr += chunk.toString("utf8")));
      if (interpreter.input === "evcxr") {
        // In non-readline mode evcxr treats U+2028 as a newline within one
        // submission, so a whole fenced block is compiled as one unit.
        child.stdin!.end(`${request.code.replaceAll("\n", "\u2028")}\n`);
      }
      child.on("error", (error: NodeJS.ErrnoException) => {
        clearTimeout(timer);
        const reason = error.code === "ENOENT" ? `${interpreter.command} is not installed or not on PATH` : error.message;
        resolve(err(`Could not run ${interpreter.command}: ${reason}`));
      });
      child.on("close", (exit_code) => {
        clearTimeout(timer);
        if (interpreter.input === "evcxr") {
          ({ stdout, stderr } = normalizeEvcxrOutput(stdout, stderr, timed_out));
        }
        resolve(ok({ stdout, stderr, exit_code, timed_out }));
      });
    });
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
