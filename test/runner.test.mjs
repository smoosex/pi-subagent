import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { buildPiArgs, buildTaskPrompt } from "../src/runner.ts";

test("buildTaskPrompt prefixes task", () => {
  assert.equal(buildTaskPrompt("hello"), "Task: hello");
});

test("buildPiArgs includes isolation flags, tools, prompt file, and task", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pi-subagent-test-"));
  try {
    const args = buildPiArgs({
      name: "explorer",
      tools: ["read", "grep"],
      thinking: "low",
      systemPrompt: "You are explorer.",
    }, "Find auth", tmp);
    assert.deepEqual(args.slice(0, 5), ["--mode", "json", "-p", "--no-session", "--no-extensions"]);
    assert.ok(args.includes("--tools"));
    assert.ok(args.includes("read,grep"));
    assert.ok(args.includes("--thinking"));
    assert.ok(args.includes("low"));
    assert.ok(args.includes("--append-system-prompt"));
    assert.equal(args.at(-1), "Task: Find auth");
    const promptIndex = args.indexOf("--append-system-prompt") + 1;
    assert.equal(fs.readFileSync(args[promptIndex], "utf8"), "You are explorer.");
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
