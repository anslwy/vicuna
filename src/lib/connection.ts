// Connection health of this window's backend (remote server, the embedded
// local backend, or the dev bridge). Transport failures (the request never
// got an answer) flip it to "lost"; a request STARTED after the outage began
// that gets any answer flips it back (a slow request from before the outage
// can't clear it). While lost, one probe at a time runs every few seconds so
// the banner clears on its own. `stale` = a live stream gave up (its events
// are gone), so the window needs a reload to catch up even if the backend
// itself was never unreachable.

export type ConnectionState = { lost: boolean; stale: boolean; since: number | null };

type Listener = (s: ConnectionState) => void;

/** Consecutive transport poll failures before the connection counts as lost
 *  (one can be a blip; each one already waited out a deadline). */
export const POLL_FAILS_FOR_LOST = 2;
export const PROBE_EVERY_MS = 4000;
export const PROBE_TIMEOUT_MS = 5000;

let state: ConnectionState = { lost: false, stale: false, since: null };
const listeners = new Set<Listener>();
let probe: (() => Promise<void>) | null = null;
let probeTimer: ReturnType<typeof setTimeout> | null = null;
let probeInFlight = false;

function set(next: ConnectionState) {
  if (next.lost === state.lost && next.stale === state.stale && next.since === state.since) return;
  state = next;
  for (const l of listeners) l(state);
}

export type ConnectionEvent =
  | { type: "fail" }
  /** an answered request; `startedAt` = when it was sent */
  | { type: "ok"; startedAt: number }
  /** a stream gave up; `transport` = it failed because nothing answered */
  | { type: "stream-gave-up"; transport: boolean };

/** Pure transition, node-tested. */
export function nextConnectionState(s: ConnectionState, ev: ConnectionEvent, now: number): ConnectionState {
  switch (ev.type) {
    case "fail":
      return s.lost ? s : { ...s, lost: true, since: now };
    case "ok":
      // a request sent before this outage began proves nothing about now
      if (!s.lost || s.since == null || ev.startedAt < s.since) return s;
      return { ...s, lost: false, since: null };
    case "stream-gave-up":
      return ev.transport ? { lost: true, stale: true, since: s.since ?? now } : { ...s, stale: true };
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

/** The bridge layer registers how to ping the backend. The probe resolves
 *  when the backend answered (an app/auth error still answers) and throws
 *  when it did not. */
export function setConnectionProbe(fn: () => Promise<void>) {
  probe = fn;
}

function scheduleProbe() {
  if (probeTimer || probeInFlight || !probe || typeof window === "undefined") return;
  probeTimer = setTimeout(async () => {
    probeTimer = null;
    if (!state.lost || !probe) return;
    probeInFlight = true;
    const startedAt = Date.now();
    try {
      await probe();
      reportTransportOk(startedAt);
    } catch {
      /* still down */
    } finally {
      probeInFlight = false;
    }
    if (state.lost) scheduleProbe();
  }, PROBE_EVERY_MS);
}

export function reportTransportFailure() {
  set(nextConnectionState(state, { type: "fail" }, Date.now()));
  scheduleProbe();
}

export function reportTransportOk(startedAt: number) {
  set(nextConnectionState(state, { type: "ok", startedAt }, Date.now()));
}

/** A live stream gave up. `transport` = because the backend stopped
 *  answering (also marks the connection lost); otherwise it only went stale. */
export function reportStreamGaveUp(transport: boolean) {
  set(nextConnectionState(state, { type: "stream-gave-up", transport }, Date.now()));
  if (transport) scheduleProbe();
}

/** Transport-level failure (the backend never answered), as opposed to an
 *  HTTP/app/auth error that proves it is reachable. Matches servers.rs
 *  `transport_error`, a proxy (tailscale serve) answering 502-504 because
 *  the server behind it is gone, a poll deadline, and a fetch that threw. */
export function isTransportError(e: unknown): boolean {
  if (e instanceof TypeError) return true; // fetch: network failure
  const m = String((e as any)?.message ?? e).toLowerCase();
  return /did not answer in time|cannot reach|^https?:\/\/\S+: |http 50[234]|timed out/.test(m);
}

/** `/health` body of a Vicuna server or bridge (not some other occupant of
 *  the port, or a proxy's error page). */
export function isVicunaHealth(j: unknown): boolean {
  return !!j && typeof j === "object" && (j as any).ok === true && (j as any).bridge === 1;
}

/** User-facing text for a Stop request that failed. A timed-out request may
 *  still have arrived, so transport failures say "couldn't confirm". */
export function stopFailureMessage(e: unknown): string {
  const detail = String((e as any)?.message ?? e);
  return isTransportError(e)
    ? `Couldn't confirm the Stop with the server (${detail}). Reload once reconnected and check whether it stopped.`
    : `Stop failed: ${detail}`;
}

/** Banner text, or null when there is nothing to show. */
export function connectionBannerText(s: ConnectionState, remote: boolean): string | null {
  if (s.lost) return remote ? "Connection to the server lost. Reconnecting…" : "Connection to Vicuna's backend lost. Reconnecting…";
  if (s.stale) return "Live updates stopped. Reload to catch up on what was missed.";
  return null;
}
