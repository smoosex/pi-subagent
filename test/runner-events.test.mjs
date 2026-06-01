import test from "node:test";
import assert from "node:assert/strict";
import { createInitialResult, getFinalAssistantText, processPiJsonEvent } from "../src/runner-events.ts";

test("extracts final assistant text from message_end events", () => {
  const result = createInitialResult({ id: "x", agent: "explorer", task: "find x" });
  const changed = processPiJsonEvent(result, {
    type: "message_end",
    message: {
      role: "assistant",
      content: [{ type: "text", text: "final answer" }],
      usage: { input: 10, output: 5, cost: { total: 0.01 }, totalTokens: 20 },
      model: "provider/model",
    },
  });
  assert.equal(changed, true);
  assert.equal(result.output, "final answer");
  assert.equal(getFinalAssistantText(result.messages), "final answer");
  assert.equal(result.usage.input, 10);
  assert.equal(result.usage.output, 5);
  assert.equal(result.usage.cost, 0.01);
  assert.equal(result.usage.contextTokens, 20);
  assert.equal(result.usage.turns, 1);
  assert.equal(result.model, "provider/model");
});

test("ignores non-json-shape events", () => {
  const result = createInitialResult({ id: "x", agent: "general", task: "review" });
  assert.equal(processPiJsonEvent(result, { type: "queue_update" }), false);
  assert.equal(result.messages.length, 0);
});
