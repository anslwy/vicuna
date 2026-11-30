import { test } from "node:test";
import assert from "node:assert/strict";
import {
  nextConnectionState,
  isTransportError,
  isVicunaHealth,
  stopFailureMessage,
  connectionBannerText,
  type ConnectionState
} from "../src/lib/connection.ts";

const ok: ConnectionState = { lost: false, stale: false, since: null };

test("fail marks lost once and keeps the first outage time", () => {
  const a = nextConnectionState(ok, { type: "fail" }, 10);
  assert.deepEqual(a, { lost: true, stale: false, since: 10 });
  assert.equal(nextConnectionState(a, { type: "fail" }, 20), a);
});

test("only a request sent after the outage began clears it", () => {
  const lost = nextConnectionState(ok, { type: "fail" }, 100);
  assert.equal(nextConnectionState(lost, { type: "ok", startedAt: 50 }, 120), lost, "late answer from before the outage");
  assert.deepEqual(nextConnectionState(lost, { type: "ok", startedAt: 100 }, 130), ok);
  assert.equal(nextConnectionState(ok, { type: "ok", startedAt: 1 }, 2), ok);
});

test("a stream that gave up without a transport failure is stale, not lost", () => {
  const stale = nextConnectionState(ok, { type: "stream-gave-up", transport: false }, 5);
  assert.deepEqual(stale, { lost: false, stale: true, since: null });
  const both = nextConnectionState(ok, { type: "stream-gave-up", transport: true }, 5);
  assert.deepEqual(both, { lost: true, stale: true, since: 5 });
  assert.deepEqual(nextConnectionState(both, { type: "ok", startedAt: 6 }, 7), { lost: false, stale: true, since: null });
});

test("transport errors are told apart from answered app/auth errors", () => {
  for (const m of [
    "https://vps.ts.net:8443 did not answer in time.",
    "Cannot reach http://x:7421. Is `vicuna serve` running there?",
    "http://x:7421: error sending request",
    "HTTP 502 Bad Gateway",
    "bridge work_agent_stop failed: HTTP 504",
    "poll did not answer in time"
  ]) assert.equal(isTransportError(new Error(m)), true, m);
  assert.equal(isTransportError(new TypeError("Failed to fetch")), true);
  for (const m of [
    "unknown turn",
    "The server rejected the token. Reconnect with its current token.",
    "That server is no longer in your list.",
    "HTTP 500 Internal Server Error",
    "poll 401",
    "Unexpected token < in JSON at position 0"
  ]) assert.equal(isTransportError(new Error(m)), false, m);
});

test("health identity accepts only a Vicuna body", () => {
  assert.equal(isVicunaHealth({ ok: true, bridge: 1 }), true);
  assert.equal(isVicunaHealth({ ok: true, bridge: 1, server: true }), true);
  assert.equal(isVicunaHealth({ ok: true }), false);
  assert.equal(isVicunaHealth(null), false);
  assert.equal(isVicunaHealth("<html>"), false);
});

test("stop failures say couldn't confirm for transport, plain otherwise", () => {
  assert.match(stopFailureMessage(new Error("https://x did not answer in time.")), /^Couldn't confirm the Stop/);
  assert.equal(stopFailureMessage(new Error("unknown turn")), "Stop failed: unknown turn");
});

test("banner text", () => {
  assert.equal(connectionBannerText(ok, true), null);
  assert.match(connectionBannerText({ lost: true, stale: false, since: 1 }, true)!, /server lost/);
  assert.match(connectionBannerText({ lost: true, stale: true, since: 1 }, false)!, /backend lost/);
  assert.match(connectionBannerText({ lost: false, stale: true, since: null }, true)!, /Reload to catch up/);
});
