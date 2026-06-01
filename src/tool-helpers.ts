import { isResultError, type SubagentResult } from "./types.ts";
import type { SubagentParamsInput } from "./schema.ts";

const OUTPUT_CAP = 50 * 1024;
const MAX_TASKS = 6;

export function truncateOutput(output: string, cap = OUTPUT_CAP): string {
  if (Buffer.byteLength(output, "utf8") <= cap) return output;
  let truncated = output.slice(0, cap);
  while (Buffer.byteLength(truncated, "utf8") > cap) truncated = truncated.slice(0, -1);
  return `${truncated}\n\n[Subagent output truncated. Full output is preserved in tool details.]`;
}

export function resultText(result: Pick<SubagentResult, "output" | "stderr" | "errorMessage">): string {
  return result.output || result.errorMessage || result.stderr || "(no output)";
}

export function formatFinalText(results: readonly SubagentResult[]): string {
  const succeeded = results.filter((result) => !isResultError(result)).length;

  // The final text is intentionally self-contained for JSON/print modes and for
  // transcript readers that do not replay the custom renderer details.
  const sections = results.map((result) => {
    const label = result.label ? ` ${result.label}` : "";
    const status = isResultError(result) ? `failed${result.errorMessage ? `: ${result.errorMessage}` : ""}` : "completed";
    return `## ${result.agent}${label} — ${status}\n\n${truncateOutput(resultText(result))}`;
  });
  return `Subagents completed: ${succeeded}/${results.length} succeeded\n\n${sections.join("\n\n---\n\n")}`;
}

export function validateMode(params: SubagentParamsInput): string | undefined {
  const hasSingle = Boolean(params.agent || params.task);
  const hasParallel = Array.isArray(params.tasks) && params.tasks.length > 0;
  if (hasSingle && hasParallel) return "Provide either agent+task or tasks[], not both.";
  if (!hasSingle && !hasParallel) return "Provide either agent+task or tasks[].";
  if (hasSingle && (!params.agent || !params.task)) return "Single mode requires both agent and task.";
  if (hasParallel && (params.tasks?.length ?? 0) > MAX_TASKS) return `Too many tasks (${params.tasks?.length ?? 0}). Maximum is ${MAX_TASKS}.`;
  return undefined;
}
