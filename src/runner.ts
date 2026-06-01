import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { resolvePiSpawn, type PiSpawnResolver } from "./pi-spawn.ts";
import { createInitialResult, processPiJsonEvent } from "./runner-events.ts";
import type { AgentRunConfig, SubagentResult } from "./types.ts";

const SIGKILL_TIMEOUT_MS = 5000;
const TASK_ARG_LIMIT = 8000;

export interface RunSubagentInput {
  id: string;
  agent: AgentRunConfig;
  label?: string;
  task: string;
  cwd?: string;
  signal?: AbortSignal;
  onUpdate?: (result: SubagentResult) => void;
  spawnResolver?: PiSpawnResolver;
}

export function buildTaskPrompt(task: string): string {
  return `Task: ${task}`;
}

function safeStem(value: string): string {
  return value.replace(/[^\w.-]+/g, "_").slice(0, 80) || "subagent";
}

function writeTempFile(dir: string, name: string, content: string): string {
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, content, { encoding: "utf8", mode: 0o600 });
  return filePath;
}

export function buildPiArgs(agent: AgentRunConfig, task: string, tempDir: string): string[] {
  const args = ["--mode", "json", "-p", "--no-session", "--no-extensions"];

  if (agent.model) args.push("--model", agent.model);
  if (agent.thinking) args.push("--thinking", agent.thinking);
  if (agent.tools?.length) args.push("--tools", agent.tools.join(","));

  if (agent.systemPrompt?.trim()) {
    // Append role prompts so Pi keeps its default tool descriptions and
    // guidelines. Use a file so long prompts avoid argv limits and process lists.
    const promptPath = writeTempFile(tempDir, `prompt-${safeStem(agent.name)}.md`, agent.systemPrompt);
    args.push("--append-system-prompt", promptPath);
  }

  const taskPrompt = buildTaskPrompt(task);
  if (taskPrompt.length > TASK_ARG_LIMIT) {
    // Pi expands @file arguments before sending the prompt, so large delegated
    // tasks can use the same path-based input mechanism as normal CLI runs.
    const taskPath = writeTempFile(tempDir, "task.md", taskPrompt);
    args.push(`@${taskPath}`);
  } else {
    args.push(taskPrompt);
  }

  return args;
}

export async function runSubagent({
  id,
  agent,
  label,
  task,
  cwd,
  signal,
  onUpdate,
  spawnResolver = resolvePiSpawn,
}: RunSubagentInput): Promise<SubagentResult> {
  const result = createInitialResult({ id, agent: agent.name, label, task });
  let tempDir: string | undefined;
  let abortHandler: (() => void) | undefined;
  let killTimer: NodeJS.Timeout | undefined;

  const emitUpdate = (): void => {
    // Copy mutable containers so renderers never observe a half-mutated result
    // while stdout/stderr events are being processed.
    onUpdate?.({ ...result, messages: [...result.messages], usage: { ...result.usage } });
  };

  try {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagent-"));
    const piArgs = buildPiArgs(agent, task, tempDir);
    const invocation = spawnResolver();
    const child = spawn(invocation.command, [...invocation.prefixArgs, ...piArgs], {
      cwd,
      shell: false,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        PI_SUBAGENT_CHILD: "1",
        // Child runs are deliberately isolated from installed extensions. Without
        // this, a delegated agent could discover this package again and recurse.
      },
    });

    emitUpdate();

    let stdoutBuffer = "";
    const processLine = (line: string): void => {
      if (!line.trim()) return;
      let event: unknown;
      try {
        event = JSON.parse(line);
      } catch {
        return;
      }
      if (processPiJsonEvent(result, event)) emitUpdate();
    };

    child.stdout.on("data", (chunk: Buffer | string) => {
      stdoutBuffer += chunk.toString();
      const lines = stdoutBuffer.split("\n");
      stdoutBuffer = lines.pop() ?? "";
      for (const line of lines) processLine(line);
    });

    child.stderr.on("data", (chunk: Buffer | string) => {
      result.stderr += chunk.toString();
      emitUpdate();
    });

    const exitCode = await new Promise<number>((resolve) => {
      let settled = false;

      const appendError = (message: string): void => {
        result.errorMessage = message;
        if (!result.stderr.includes(message)) result.stderr += message;
      };

      const finish = (code: number): void => {
        if (settled) return;
        settled = true;
        resolve(code);
      };

      child.on("error", (error: Error) => {
        appendError(error instanceof Error ? error.message : String(error));
        finish(1);
      });

      child.on("close", (code: number | null, signalName: NodeJS.Signals | null) => {
        if (settled) return;

        // JSON streams can end without a trailing newline; process the final
        // buffered event before deriving status/output.
        if (stdoutBuffer.trim()) processLine(stdoutBuffer);

        if (code !== null) {
          finish(code);
          return;
        }

        if (result.status === "aborted") {
          finish(1);
          return;
        }

        appendError(
          signalName
            ? `Child pi was terminated by signal ${signalName}.`
            : "Child pi exited without an exit code.",
        );
        finish(1);
      });

      abortHandler = () => {
        result.status = "aborted";
        result.stopReason = "aborted";
        result.errorMessage = "Subagent was aborted.";
        child.kill("SIGTERM");
        killTimer = setTimeout(() => {
          if (!child.killed) child.kill("SIGKILL");
        }, SIGKILL_TIMEOUT_MS);
      };

      if (signal?.aborted) abortHandler();
      else signal?.addEventListener("abort", abortHandler, { once: true });
    });

    result.exitCode = exitCode;
    result.completedAt = Date.now();
    if (result.status !== "aborted") {
      result.status = exitCode === 0 && result.stopReason !== "error" ? "completed" : "failed";
      if (result.status === "failed" && !result.errorMessage) {
        result.errorMessage = result.stderr.trim() || `Child pi exited with code ${exitCode}.`;
      }
    }
    emitUpdate();
    return result;
  } finally {
    if (abortHandler) signal?.removeEventListener("abort", abortHandler);
    if (killTimer) clearTimeout(killTimer);
    if (tempDir) {
      try {
        fs.rmSync(tempDir, { recursive: true, force: true });
      } catch {
        // Best effort cleanup.
      }
    }
  }
}
