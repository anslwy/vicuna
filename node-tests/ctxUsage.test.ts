import assert from "node:assert/strict";
import test from "node:test";
import { workContextTokens, preambleTokens, PREAMBLE_CHAR_CAP } from "../src/lib/ctxUsage.ts";

const est = (ms: { content?: string }[]) => ms.reduce((n, m) => n + Math.ceil((m.content?.length ?? 0) / 4) + 4, 0);
const big = "x".repeat(200_000);
const msgs = [
  { role: "user", content: big },
  { role: "assistant", content: big },
  { role: "user", content: "is everything up?" },
  { role: "assistant", content: "checking" },
];

test("no handoff counts the whole visible history", () => {
  assert.equal(workContextTokens(msgs, 0, -1, est), est(msgs));
});

test("after a handoff the prior history counts only as the capped preamble", () => {
  const used = workContextTokens(msgs, 0, 3, est);
  assert.equal(used, preambleTokens(msgs.slice(0, 2)) + est(msgs.slice(2)));
  assert.ok(used < (PREAMBLE_CHAR_CAP + 1000) / 4);
});

test("a handoff before the compaction boundary is ignored", () => {
  assert.equal(workContextTokens(msgs, 2, 1, est), est(msgs.slice(2)));
});

test("empty prior history has no preamble", () => {
  assert.equal(preambleTokens([]), 0);
});

import { workWindowSource, harnessSpent } from "../src/lib/ctxUsage.ts";

test("Work models resolve to their own window, not the Chat model's", () => {
  assert.deepEqual(workWindowSource("claude/opus"), { kind: "known", tokens: 200_000 });
  assert.deepEqual(workWindowSource("claude@work/sonnet[1m]"), { kind: "known", tokens: 1_000_000 });
  assert.deepEqual(workWindowSource("codex/gpt-6.2-sol"), { kind: "known", tokens: 272_000 });
  assert.deepEqual(workWindowSource("agy/gemini-4-neon-medium"), { kind: "known", tokens: 1_048_576 });
  assert.deepEqual(workWindowSource("ollama/qwen3:8b"), { kind: "ollama", model: "qwen3:8b" });
  assert.deepEqual(workWindowSource("pi/ollama/deepseek-v4.1-flash:cloud"), { kind: "ollama", model: "deepseek-v4.1-flash:cloud" });
  assert.deepEqual(workWindowSource("openrouter/anthropic/claude-sonnet"), { kind: "openrouter", id: "anthropic/claude-sonnet" });
  assert.equal(workWindowSource("opencode/deepseek-v4.1-flash-free"), null);
  assert.equal(workWindowSource(""), null);
});

test("Spent counts only the harness the session runs on now", () => {
  const h = (m: string | null | undefined) => (m ? m.split("/")[0] : null);
  const msgs = [
    { role: "assistant", model: "codex/gpt", genCost: 1800 },
    { role: "user" },
    { role: "assistant", model: "claude/opus", genCost: 1.5 },
    { role: "user" },
    { role: "assistant", model: "claude/opus", genCost: 2 },
  ];
  assert.equal(harnessSpent(msgs, h), 3.5);
  assert.equal(harnessSpent(msgs.slice(0, 1), h), 1800);
  assert.equal(harnessSpent([], h), 0);
});
