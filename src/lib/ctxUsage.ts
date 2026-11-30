/** Context-usage math for the Work header ring.
 *
 *  After a context handoff (harness or workspace change) the new engine
 *  session does not see the whole transcript: it gets Vicuna's history
 *  preamble (`acp::history_preamble`: text only, `Role: text` lines joined by
 *  blank lines, trimmed to the last 40,000 chars) plus the turns since. The
 *  ring has to count that, not the full history the old session carried. */

export const PREAMBLE_CHAR_CAP = 40_000;

type Msg = { role: string; content?: string; images?: string[]; tool_calls?: unknown };

/** Tokens of the preamble a fresh session gets for `prior` (mirrors the Rust
 *  builder: user/assistant text only, capped, ~4 chars per token). */
export function preambleTokens(prior: readonly Msg[]): number {
  let chars = 0;
  let lines = 0;
  for (const m of prior) {
    const text = (m.content ?? "").trim();
    if (!text || (m.role !== "user" && m.role !== "assistant")) continue;
    chars += text.length + (m.role === "user" ? 6 : 11) + (lines ? 2 : 0);
    lines++;
  }
  if (!lines) return 0;
  return Math.ceil((Math.min(chars, PREAMBLE_CHAR_CAP) + 64) / 4);
}

/** Model-visible tokens of a Work session.
 *  `start` = first model-visible index (after a summary/clear),
 *  `handoff` = index of the newest reply that began a handoff, or -1. */
export function workContextTokens(
  messages: readonly Msg[],
  start: number,
  handoff: number,
  estimate: (ms: Msg[]) => number
): number {
  const from = Math.max(0, start);
  if (handoff < 0 || handoff <= from) return estimate(messages.slice(from));
  // The handoff turn starts at the user message that prompted that reply.
  let cut = handoff;
  for (let k = handoff - 1; k >= from; k--) {
    if (messages[k].role === "user") {
      cut = k;
      break;
    }
    if (messages[k].role === "assistant") break;
  }
  return preambleTokens(messages.slice(from, cut)) + estimate(messages.slice(cut));
}

/** Where to find a Work model's context window. No harness reports it, so
 *  Ollama/OpenRouter models are looked up like Chat mode and the rest come
 *  from a table of published windows (best effort). `model` is a reply label:
 *  `claude/opus`, `codex/gpt-6.2-sol`, `agy/gemini-…`, `pi/ollama/qwen3`,
 *  or opencode's bare `provider/model`. */
export type WindowSource =
  | { kind: "known"; tokens: number }
  | { kind: "ollama"; model: string }
  | { kind: "openrouter"; id: string };

const WRAPPERS = new Set(["pi", "fx", "opencode"]);

export function workWindowSource(model: string | null | undefined): WindowSource | null {
  let m = (model ?? "").trim();
  if (!m) return null;
  if (/\[1m\]|-1m\b/i.test(m)) return { kind: "known", tokens: 1_000_000 };
  let parts = m.split("/");
  let harness = parts[0].replace(/@.*$/, "").toLowerCase();
  // pi/fx (and opencode's own `opencode/…` zen models) wrap a provider/model id
  if (WRAPPERS.has(harness) && parts.length > 2) {
    parts = parts.slice(1);
    harness = parts[0].toLowerCase();
  }
  const rest = parts.slice(1).join("/");
  const name = (rest || parts[0]).toLowerCase();
  if (harness === "ollama" && rest) return { kind: "ollama", model: rest };
  if (harness === "openrouter" && rest) return { kind: "openrouter", id: rest };
  if (harness === "claude" || harness === "anthropic" || /claude|opus|sonnet|haiku/.test(name)) return { kind: "known", tokens: 200_000 };
  if (harness === "agy" || harness === "google" || harness === "gemini" || /gemini/.test(name)) return { kind: "known", tokens: 1_048_576 };
  if (harness === "codex" || harness === "openai" || /^gpt-|^o\d/.test(name)) return { kind: "known", tokens: 272_000 };
  return null;
}

/** Spend of the harness the session runs on now: the newest replies'
 *  `genCost` back to the last switch to another harness (a workspace-only
 *  handoff keeps the same harness, so it keeps counting). */
export function harnessSpent(
  messages: readonly { role: string; model?: string | null; genCost?: number | null }[],
  harnessOf: (model: string | null | undefined) => string | null
): number {
  let current: string | null = null;
  let total = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== "assistant") continue;
    const h = harnessOf(m.model);
    if (h) {
      if (current == null) current = h;
      else if (h !== current) break;
    }
    if (typeof m.genCost === "number" && Number.isFinite(m.genCost)) total += m.genCost;
  }
  return total;
}
