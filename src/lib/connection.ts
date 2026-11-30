// Connection health of this window's backend (remote server, the embedded
// local backend, or the dev bridge). Transport failures (the request never
// got an answer) flip it to "lost"; any answered request flips it back.
// While lost, a cheap probe runs every few seconds so the banner clears on
// its own when the link comes back. `stale` remembers that a live stream
// gave up during the outage: its events are gone, so the window needs a
// reload to catch up even after the connection returns.

export type ConnectionState = { lost: boolean; stale: boolean; since: number | null };

type Listener = (s: ConnectionState) => void;

/** Consecutive long-poll failures before a channel counts as disconnected
 *  (a single failure can be a blip; each one already waited for a timeout). */
export const POLL_FAILS_FOR_LOST = 2;
export const PROBE_EVERY_MS = 4000;

let state: ConnectionState = { lost: false, stale: false, since: null };
const listeners = new Set<Listener>();
let probe: (() => Promise<void>) | null = null;
let probeTimer: ReturnType<typeof setTimeout> | null = null;

function set(next: ConnectionState) {
  if (next.lost === state.lost && next.stale === state.stale && next.since === state.since) return;
  state = next;
  for (const l of listeners) l(state);
}

/** Pure transition, node-tested. */
export function nextConnectionState(
  s: ConnectionState,
  ev: "fail" | "ok" | "stream-lost" | "reloaded",
  now: number
): ConnectionState {
  switch (ev) {
    case "fail":
      return s.lost ? s : { ...s, lost: true, since: now };
    case "ok":
      return s.lost ? { ...s, lost: false, since: null } : s;
    case "stream-lost":
      return { lost: true, stale: true, since: s.since ?? now };
    case "reloaded":
      return { lost: false, stale: false, since: null };
  }
}

export function connectionState(): ConnectionState {
  return state;
}

export function onConnectionChange(l: Listener): () => void {
  listeners.add(l);
  l(state);
  return () => listeners.delete(l);
}

/** The bridge layer registers how to ping the backend. */
export function setConnectionProbe(fn: () => Promise<void>) {
  probe = fn;
}

function scheduleProbe() {
  if (probeTimer || !probe || typeof window === "undefined") return;
  probeTimer = setTimeout(async () => {
    probeTimer = null;
    if (!state.lost || !probe) return;
    try {
      await probe();
      reportTransportOk();
    } catch {
      /* still down */
    }
    if (state.lost) scheduleProbe();
  }, PROBE_EVERY_MS);
}

export function reportTransportFailure() {
  set(nextConnectionState(state, "fail", Date.now()));
  scheduleProbe();
}

export function reportTransportOk() {
  set(nextConnectionState(state, "ok", Date.now()));
}

/** A live stream gave up because the backend stopped answering. */
export function reportStreamLost() {
  set(nextConnectionState(state, "stream-lost", Date.now()));
  scheduleProbe();
}

/** Transport-level failure from `server_call` (the server never answered),
 *  as opposed to an HTTP/app error that proves it is reachable. */
export function isTransportError(e: unknown): boolean {
  const m = String((e as any)?.message ?? e).toLowerCase();
  // shapes of servers.rs `transport_error`, plus a proxy (tailscale serve)
  // answering 502-504 because the server behind it is gone
  return /did not answer in time|cannot reach|^https?:\/\/\S+: |http 50[234]|timed out/.test(m);
}
