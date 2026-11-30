import { test } from "node:test";
import assert from "node:assert/strict";
import { nextConnectionState, type ConnectionState } from "../src/lib/connection.ts";

const ok: ConnectionState = { lost: false, stale: false, since: null };

test("fail marks lost once, keeps the first time", () => {
  const a = nextConnectionState(ok, "fail", 10);
  assert.deepEqual(a, { lost: true, stale: false, since: 10 });
  assert.equal(nextConnectionState(a, "fail", 20), a);
});

test("ok clears lost but a lost stream stays stale until reload", () => {
  assert.deepEqual(nextConnectionState(nextConnectionState(ok, "fail", 1), "ok", 2), ok);
  const s = nextConnectionState(ok, "stream-lost", 5);
  const back = nextConnectionState(s, "ok", 6);
  assert.deepEqual(back, { lost: false, stale: true, since: null });
  assert.deepEqual(nextConnectionState(back, "reloaded", 7), ok);
});
