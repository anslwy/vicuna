/** Reconcile a window's tracked Work turn against the server's `work_agent_live`
 *  map. When a laptop sleeps (lid closed) mid-turn, the server may drain the
 *  final `done` event into a half-open TCP socket or reap an idle reader queue
 *  after 90 s. On wake, polling returns empty batches forever and the UI stays
 *  stuck streaming until a manual reload.
 *
 *  Pure so it is node-tested; ChatApp owns the side effects. */

export type WorkTurnReconcileAction =
  /** Turn is still live on the server and healthy — clear any miss count. */
  | "keep"
  /** Turn is still live on the server, but a wake/transport gap may have
   *  dropped events or reaped the reader queue — re-snapshot and reattach. */
  | "resync"
  /** First tick the turn disappeared from `work_agent_live`: give a normal
   *  `done`/`error` event one tick to arrive (e.g. while `finalize` writes). */
  | "grace"
  /** Turn is gone (2nd consecutive miss, or a newer turn already owns the
   *  session) — stop the old channel, settle, and fetch the final transcript. */
  | "settle";

export interface WorkTurnReconcileInput {
  /** Backend turn id this window is currently tracking (undefined while
   *  `work_agent_start` is still in flight). */
  currentTurnId: string | undefined;
  /** Backend turn id currently reported live by `work_agent_live` for this
   *  session (undefined if no turn is live for this session). */
  liveTurnId: string | undefined;
  /** Whether the previous reconcile tick already observed this turn missing. */
  previouslyMissing: boolean;
  /** True after a detected sleep/wake, visibility return after idle, online
   *  event, or BridgeChannel gap/gone signal. */
  resyncIfLive?: boolean;
}

export function workTurnReconcileAction(s: WorkTurnReconcileInput): WorkTurnReconcileAction {
  if (!s.currentTurnId) return "keep";
  if (s.liveTurnId === s.currentTurnId) {
    return s.resyncIfLive ? "resync" : "keep";
  }
  // A newer turn already started on the server for this session, which only
  // happens after the previous turn finalized and wrote its transcript.
  if (s.liveTurnId && s.liveTurnId !== s.currentTurnId) return "settle";
  // Absent from `work_agent_live`: give a normal terminal event one tick to
  // land before settling from the server's persisted transcript.
  return s.previouslyMissing ? "settle" : "grace";
}
