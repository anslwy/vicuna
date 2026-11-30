/** Follow-ups typed while a Work turn runs. The server-side setting
 *  (`WorkEngineInfo.sendNow`, default on) decides whether they interrupt
 *  the running step and go now, or queue until the agent finishes. */

/** Missing (older server) = on, the default. */
export function followUpSendsNow(info: { sendNow?: boolean } | null | undefined): boolean {
  return info?.sendNow ?? true;
}

/** `/send_now` (optionally followed by a message) typed into the composer
 *  while a turn runs. Returns the extra text, or null when it isn't the
 *  command. */
export function parseSendNow(text: string): { rest: string } | null {
  const m = /^\/send_now(?:@\S+)?(?:\s+([\s\S]*))?$/.exec(text.trim());
  return m ? { rest: (m[1] ?? "").trim() } : null;
}

export function runningPlaceholder(sendNow: boolean): string {
  return sendNow
    ? "Send a follow-up — it interrupts the agent and goes now…"
    : "Queue a follow-up — it joins when the agent finishes (/send_now sends it now)…";
}

export function queuedHint(sendNow: boolean): string {
  return sendNow ? "sending now · interrupting the agent…" : "queued · joins when the agent finishes · ↑ sends now";
}

/** The session that queued a message into another session's running turn
 *  (vicuna-mcp `manage_sessions` send). Absent = the user's own follow-up. */
export type QueuedFrom = { id: string; title?: string };

/** Label of a queued chip sent by another session; null for the user's own. */
export function queuedFromLabel(from: QueuedFrom | null | undefined): string | null {
  if (!from || !from.id) return null;
  const title = (from.title ?? "").trim() || "another session";
  return `Queued from ${title} · the agent will read it`;
}

export type QueuedEntry<M> = { chatId: string; id: string; msg: M; from?: QueuedFrom; remote?: boolean };

/** Merge a server `queued` event (or a reattach snapshot's `pendingQueue`
 *  row) into the queued list: once per id, so the window that queued it
 *  locally never shows it twice. Rows arriving this way are `remote`. */
export function mergeQueued<M>(
  list: QueuedEntry<M>[],
  chatId: string,
  row: { id?: string; message?: M | null; from?: QueuedFrom | null }
): QueuedEntry<M>[] {
  if (!row.id || !row.message) return list;
  const at = list.findIndex((q) => q.id === row.id);
  if (at >= 0) {
    // the local copy may not know its sender yet
    if (!row.from || list[at].from) return list;
    const next = [...list];
    next[at] = { ...list[at], from: row.from };
    return next;
  }
  return [...list, { chatId, id: row.id, msg: row.message, ...(row.from?.id ? { from: row.from } : {}), remote: true }];
}
