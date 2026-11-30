/** Long sessions render only their last messages; scrolling near the top
 *  adds earlier ones a page at a time. While the full copy of a server
 *  session is still loading, its tail preview (`chats_get {tail}`) is shown
 *  and nothing before the preview's offset can render yet. */

export const MESSAGE_PAGE = 20;
/** messages fetched for the instant preview of a session being opened */
export const TAIL_FETCH = 40;
/** px from the top of the thread at which the next page is added */
export const LOAD_EARLIER_PX = 400;

export type TailPreview<M> = { offset: number; messages: M[] };

/** First message index to render, or null for "nothing yet" (skeleton). */
export function renderStart(total: number, chosen: number | null, partial: boolean, previewOffset: number | null): number | null {
  const base = Math.min(Math.max(0, chosen ?? total - MESSAGE_PAGE), total);
  if (!partial) return base;
  if (previewOffset == null) return null;
  return Math.max(base, previewOffset);
}

/** Start after adding one page of earlier messages (never below the floor). */
export function earlierStart(start: number, floor = 0): number {
  return Math.max(floor, start - MESSAGE_PAGE);
}

/** The rows to draw: index + message, preview text past the offset. */
export function windowRows<M>(messages: M[], start: number, preview: TailPreview<M> | null): { i: number; m: M }[] {
  const rows: { i: number; m: M }[] = [];
  for (let i = start; i < messages.length; i++) {
    const m = preview && i >= preview.offset ? (preview.messages[i - preview.offset] ?? messages[i]) : messages[i];
    rows.push({ i, m });
  }
  return rows;
}
