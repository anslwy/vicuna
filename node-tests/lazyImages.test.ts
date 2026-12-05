import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isImageRef, modelImages } from "../src/lib/imageRefs.ts";

const root = new URL("..", import.meta.url).pathname;
const app = readFileSync(root + "src/lib/ChatApp.svelte", "utf8");

test("references are recognized and never reach a model", () => {
  assert.equal(isImageRef("vicuna-img:abc"), true);
  assert.equal(isImageRef("data:image/png;base64,AA"), false);
  assert.deepEqual(modelImages(["vicuna-img:a", "data:image/png;base64,AA"]), ["data:image/png;base64,AA"]);
  assert.equal(modelImages(["vicuna-img:a"]), undefined);
  assert.equal(modelImages(undefined), undefined);
});

test("every full session load asks for lazy images", () => {
  const calls = app.match(/"chats_get", \{[^}]*\}/g) ?? [];
  assert.ok(calls.length > 0);
  for (const c of calls) assert.match(c, /lazyImages: true/, c);
});

test("message pictures render through LazyImg", () => {
  assert.doesNotMatch(app, /<img src=\{img\}/);
});

test("attaching to a live turn asks for lazy images and never reads a failure as an ended turn", () => {
  const work = readFileSync(root + "src/lib/work.ts", "utf8");
  const fn = work.slice(work.indexOf("export async function attachWorkAgentSnapshot")).split("\n}\n")[0];
  assert.match(fn, /"work_agent_attach", \{ sessionId, lazyImages: true \}/);
  assert.match(fn, /throw e;/);
});
