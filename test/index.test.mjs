import test from "node:test";
import assert from "node:assert/strict";
import { formatFinalText, validateMode } from "../src/tool-helpers.ts";

test("validateMode enforces exactly one mode", () => {
  assert.equal(validateMode({}), "Provide either agent+task or tasks[].");
  assert.equal(validateMode({ agent: "explorer" }), "Single mode requires both agent and task.");
  assert.equal(validateMode({ task: "x" }), "Single mode requires both agent and task.");
  assert.equal(validateMode({ agent: "explorer", task: "x", tasks: [{ agent: "general", task: "y" }] }), "Provide either agent+task or tasks[], not both.");
  assert.equal(validateMode({ agent: "explorer", task: "x" }), undefined);
  assert.equal(validateMode({ tasks: [{ agent: "general", task: "x" }] }), undefined);
});

test("formatFinalText summarizes results", () => {
  const text = formatFinalText([
    { agent: "general", label: "security", status: "completed", exitCode: 0, output: "ok", usage: {}, stderr: "" },
    { agent: "general", label: "perf", status: "failed", exitCode: 1, output: "", errorMessage: "boom", usage: {}, stderr: "" },
  ]);
  assert.match(text, /Subagents completed: 1\/2 succeeded/);
  assert.match(text, /general security — completed/);
  assert.match(text, /general perf — failed: boom/);
});
