import assert from "node:assert/strict";
import test from "node:test";
import { newJobId, progressFraction, progressLabel } from "../src/lib/installProgress.ts";

const MB = 1024 * 1024;

test("download progress shows bytes and percent when the size is known", () => {
  const s = { phase: "Downloading tool.gz", done: 12 * MB, total: 64 * MB, cancelled: false };
  assert.equal(progressFraction(s), 0.1875);
  assert.equal(progressLabel(s), "Downloading tool.gz · 12.0 MB / 64.0 MB (18%)");
});

test("unknown size is indeterminate; other phases show just the phase", () => {
  const s = { phase: "Downloading tool", done: 3 * MB, total: null, cancelled: false };
  assert.equal(progressFraction(s), null);
  assert.equal(progressLabel(s), "Downloading tool · 3.0 MB");
  assert.equal(progressLabel({ phase: "Unpacking tool.gz", done: 64 * MB, total: 64 * MB, cancelled: false }), "Unpacking tool.gz…");
  assert.equal(progressFraction({ phase: "Unpacking tool.gz", done: 1, total: 1, cancelled: false }), null);
  assert.equal(progressLabel(null), "Starting…");
});

test("job ids are short and distinct", () => {
  const a = newJobId();
  assert.ok(a.length <= 64 && a !== newJobId());
});
