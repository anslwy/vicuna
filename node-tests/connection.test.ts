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

import { isTransportError } from "../src/lib/connection.ts";

test("transport errors are told apart from answered app errors", () => {
  for (const m of [
    "https://vps.ts.net:8443 did not answer in time.",
    "Cannot reach http://x:7421. Is `vicuna serve` running there?",
    "http://x:7421: error sending request",
    "HTTP 502 Bad Gateway",
    "bridge work_agent_stop failed: HTTP 504"
  ]) assert.equal(isTransportError(new Error(m)), true, m);
  for (const m of [
    "unknown turn",
    "The server rejected the token. Reconnect with its current token.",
    "That server is no longer in your list.",
    "HTTP 500 Internal Server Error",
    "workspace folder not found"
  ]) assert.equal(isTransportError(new Error(m)), false, m);
});
