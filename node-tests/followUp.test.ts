import assert from "node:assert/strict";
import test from "node:test";
import { followUpSendsNow, parseSendNow, runningPlaceholder, queuedHint, queuedFromLabel, mergeQueued } from "../src/lib/followUp.ts";

test("follow-ups send now by default, including older servers that omit the field", () => {
  assert.equal(followUpSendsNow(null), true);
  assert.equal(followUpSendsNow({}), true);
  assert.equal(followUpSendsNow({ sendNow: true }), true);
  assert.equal(followUpSendsNow({ sendNow: false }), false);
});

test("/send_now is recognised with or without a message", () => {
  assert.deepEqual(parseSendNow("/send_now"), { rest: "" });
  assert.deepEqual(parseSendNow("  /send_now  "), { rest: "" });
  assert.deepEqual(parseSendNow("/send_now@VicunaBot"), { rest: "" });
  assert.deepEqual(parseSendNow("/send_now also check the tests"), { rest: "also check the tests" });
  assert.equal(parseSendNow("/send_nowx"), null);
  assert.equal(parseSendNow("please /send_now"), null);
  assert.equal(parseSendNow("/compact"), null);
});

test("running hints match the active mode", () => {
  assert.match(runningPlaceholder(true), /interrupts/);
  assert.match(runningPlaceholder(false), /joins when the agent finishes/);
  assert.match(runningPlaceholder(false), /\/send_now/);
  assert.match(queuedHint(false), /↑ sends now/);
  assert.match(queuedHint(true), /sending now/);
});

test("a message queued by another session is labelled with the sender; the user's own is not", () => {
  assert.equal(queuedFromLabel({ id: "lead-1", title: "Lead" }), "Queued from Lead · the agent will read it");
  assert.equal(queuedFromLabel({ id: "lead-1", title: "  " }), "Queued from another session · the agent will read it");
  assert.equal(queuedFromLabel(undefined), null);
  assert.equal(queuedFromLabel(null), null);
});

test("server queued events merge once per id and keep the sender", () => {
  const msg = { role: "user", content: "check the tests" };
  let list = mergeQueued([], "w", { id: "q1", message: msg, from: { id: "lead", title: "Lead" } });
  assert.deepEqual(list, [{ chatId: "w", id: "q1", msg, from: { id: "lead", title: "Lead" }, remote: true }]);
  // the event replayed (or the reattach snapshot) does not duplicate it
  assert.equal(mergeQueued(list, "w", { id: "q1", message: msg }), list);
  // the queuing window's local copy stays local, but learns its sender
  const local = [{ chatId: "w", id: "q2", msg }];
  list = mergeQueued(local, "w", { id: "q2", message: msg, from: { id: "lead", title: "Lead" } });
  assert.deepEqual(list, [{ chatId: "w", id: "q2", msg, from: { id: "lead", title: "Lead" } }]);
  // the user's own prompt from another device: no sender, still shown
  assert.deepEqual(mergeQueued([], "w", { id: "q3", message: msg }), [{ chatId: "w", id: "q3", msg, remote: true }]);
  // malformed rows are ignored
  assert.deepEqual(mergeQueued([], "w", { id: "", message: msg }), []);
  assert.deepEqual(mergeQueued([], "w", { id: "q4", message: null }), []);
});
