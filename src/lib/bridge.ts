// Vicuna backend routing.
//
// Three transports, one call shape (same command names + camelCase args):
//   * desktop, This computer  → `server_call` with the reserved id "local":
//     the same server `vicuna serve` runs, embedded in the app (or an already
//     running `vicuna serve` on this machine, see server/embedded.rs). So the
//     GUI and the `vicuna` CLI share one backend; Tauri IPC is left for what
//     only the desktop shell can do (windows, tray, dialogs, zoom, updates).
//   * desktop, remote server  → `server_call` (Rust forwards over HTTP(S) to
//     a headless `vicuna serve`, e.g. a VPS behind tailscale serve;
//     see src-tauri/src/servers.rs). Each server has its own window (opened
//     from the sidebar's server menu with `?server=<id>` in its URL); the main
//     window is always This computer. Constant for the life of a window.
//   * plain browser (`npm run dev`) → the loopback dev bridge
//     (`cargo run` in bridge/), so live-browser drives the real backend.
//   * plain browser on `vicuna web` → the server that served the page
//     (same origin, any port). It opens `/#token=<t>`: the fragment never
//     reaches the server or its logs; we keep it in sessionStorage and strip
//     it from the address bar.
// When none is present the call fails with the usual desktop error.

import { searchLoadedChats, type LoadedChat } from "./serverSearch";
import { POLL_FAILS_FOR_LOST, PROBE_TIMEOUT_MS, reportStreamGaveUp, reportTransportFailure, reportTransportOk, setConnectionProbe, isTransportError, isVicunaHealth } from "./connection";
import { parseHashToken, stripHashToken } from "./webToken";

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

// ---- remote server selection (desktop only) ----

/** This window's remote server id (`?server=<id>`), or null for This
 *  computer. Per window, never shared: other windows keep their own server. */
const ACTIVE_SERVER: string | null = (() => {
  try {
    if (typeof window === "undefined" || !isTauriRuntime()) return null;
    // `?server=` from open_server_window; sessionStorage (per window) keeps it
    // across reloads, since in-app navigation rewrites the URL
    let id = new URLSearchParams(window.location.search).get("server");
    if (id) sessionStorage.setItem("vicuna-window-server", id);
    else id = sessionStorage.getItem("vicuna-window-server");
    // older builds kept the choice in localStorage for the one window
    if (!id) localStorage.removeItem("vicuna-server");
    return id && /^[A-Za-z0-9_-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
})();

/** Where this window's backend calls go: its remote server, or "local"
 *  (this machine's backend) for the desktop main window. Null in a plain
 *  browser (the dev bridge). */
const TRANSPORT: string | null =
  ACTIVE_SERVER ?? (typeof window === "undefined" ? null : isTauriRuntime() ? "local" : bridgeToken() ? "bridge" : null);

/** Served by `vicuna web` (token arrived in the fragment): the backend is
 *  this page's own origin. Remembered per tab across in-app navigation. */
function webOrigin(): boolean {
  try {
    return sessionStorage.getItem("vicuna-web-origin") === "1";
  } catch {
    return false;
  }
}

/** Plain browser pointed at a real `vicuna serve` (`?bridge=PORT&token=T`):
 *  the same server-backed code path as the desktop main window, for
 *  live-browser testing. Without a token it's the old unauthenticated dev
 *  bridge (window-owned turns). */
function bridgeToken(): string | null {
  try {
    const fromHash = parseHashToken(window.location.hash);
    if (fromHash) {
      sessionStorage.setItem("vicuna-bridge-token", fromHash);
      sessionStorage.setItem("vicuna-web-origin", "1");
      history.replaceState(history.state, "", stripHashToken(window.location.href));
      return fromHash;
    }
    const fromUrl = new URLSearchParams(window.location.search).get("token");
    if (fromUrl) sessionStorage.setItem("vicuna-bridge-token", fromUrl);
    return fromUrl ?? sessionStorage.getItem("vicuna-bridge-token");
  } catch {
    return null;
  }
}

function bridgeHeaders(json: boolean): Record<string, string> {
  const h: Record<string, string> = json ? { "Content-Type": "application/json" } : {};
  const t = TRANSPORT === "bridge" ? bridgeToken() : null;
  if (t) h.Authorization = `Bearer ${t}`;
  return h;
}

/** Desktop shell talking to a server through Rust's `server_call`. */
function viaServerCall(): boolean {
  return isTauriRuntime() && TRANSPORT !== null;
}

/** This window's REMOTE server id (null = This computer). Keys per-server
 *  prefs/drafts/schedules; the main window keeps its old (null) keys. */
export function activeServerId(): string | null {
  return ACTIVE_SERVER;
}

/** The server this window's backend calls go to ("local" for This computer). */
export function backendServerId(): string | null {
  return TRANSPORT;
}

/** Backed by a Vicuna server (local or remote): chats, Work turns and
 *  scheduled sends live there, not in this window. */
export function isServerBacked(): boolean {
  return TRANSPORT !== null;
}

/** Desktop app pointed at a remote server (backend calls go there). */
export function isRemoteServer(): boolean {
  return ACTIVE_SERVER !== null;
}

/** Desktop app on its own backend: Tauri IPC applies. */
export function useLocalIpc(): boolean {
  return isTauriRuntime() && TRANSPORT === null;
}

/** Open (or focus) a server's own window, or focus the main window for
 *  This computer (null). Never replaces what the current window shows. */
export async function switchServer(id: string | null, title?: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  if (id) await invoke("open_server_window", { id, title: title ?? null });
  else await invoke("show_main_window");
}

/** The ONLY commands that run in the desktop shell instead of the API: what
 *  is about this app/machine/window itself. Everything that touches the
 *  database — is a server action (`vicuna api list`), so the CLI, headless
 *  tests and future mobile apps reach exactly what the GUI does. No silent
 *  fallback: a command missing from the server fails loudly instead of
 *  quietly running in-app. */
export const DESKTOP_CMDS = new Set([
  // app + window + tray
  "app_build_info",
  "app_get_update_channel",
  "app_set_update_channel",
  "app_check_update",
  "app_install_update",
  "github_latest_release",
  "github_download_asset",
  "show_main_window",
  "quit_app",
  "tray_get_enabled",
  "tray_set_enabled",
  "tray_set_status",
  "zoom_apply",
  "zoom_step",
  "open_server_window",
  "open_chat_window",
  "capture_scheme_url",
  // this machine's files in the OS (open with the default app)
  "work_open_path",
  // the saved-server list (this device's credentials)
  "server_list",
  "server_connect",
  "server_touch",
  "server_remove",
  "server_rename",
  "server_call",
  "server_download_file",
  "server_lb_proxy_url",
  "server_base_url",
  // Local Ollama process controls and legacy frontend-owned streams
  "ollama_chat_stream",
  "ollama_generate_stream",
  "ollama_start_server",
  "ollama_stop_server"
]);

/** Local HTTP+WS proxy URL for a remote server's `lb` daemon. */
export async function serverLbProxyUrl(id: string): Promise<string> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<string>("server_lb_proxy_url", { id });
}

/** One call to the active server: `{ok, data | error}` unwrapped. */
const QUICK_TIMEOUT_MS = 10_000;
const QUICK_CMDS = new Set(["work_validate_root", "work_ensure_scratch_workspace"]);

async function serverInvoke(cmd: string, args: Record<string, any>): Promise<any> {
  const { invoke } = await import("@tauri-apps/api/core");
  // Sign-in holds the request until the user finishes the OAuth flow.
  // Quick calls the composer awaits before a sent message even appears:
  // fail in seconds instead of the 120 s default, or a dead connection
  // swallows the send with nothing on screen.
  const timeoutMs = cmd === "mcp_signin" ? 6 * 60_000 : QUICK_CMDS.has(cmd) ? QUICK_TIMEOUT_MS : undefined;
  let r: any;
  const startedAt = Date.now();
  try {
    r = await invoke<any>("server_call", { id: TRANSPORT, path: "/invoke", body: { cmd, args }, timeoutMs });
  } catch (e) {
    // no answer at all (network down, timeout); an app error still answers
    if (isTransportError(e)) reportTransportFailure();
    else reportTransportOk(startedAt);
    throw e;
  }
  reportTransportOk(startedAt);
  if (!r?.ok) throw new Error(r?.error ?? `${cmd} failed on the server`);
  return r.data ?? null;
}

// ---- loopback dev bridge (plain browser) ----

function bridgePort(): number {
  try {
    // in-app navigation drops the query, so remember ?bridge= per tab
    const fromUrl = new URLSearchParams(window.location.search).get("bridge");
    if (fromUrl) sessionStorage.setItem("vicuna-bridge-port", fromUrl);
    const q = fromUrl ?? sessionStorage.getItem("vicuna-bridge-port");
    const n = q ? parseInt(q, 10) : NaN;
    if (Number.isFinite(n) && n > 0 && n < 65536) return n;
  } catch {
    /* ignore */
  }
  return 1421;
}

function bridgeBase(): string {
  if (webOrigin()) return window.location.origin;
  return `http://127.0.0.1:${bridgePort()}`;
}

/** Base URL this window's iframes load server routes from (plugin panels).
 *  Desktop windows ask Rust (embedded backend for "local", the saved URL for
 *  a remote server); a bridged browser uses its loopback bridge. */
export async function backendBaseUrl(): Promise<string | null> {
  if (TRANSPORT && TRANSPORT !== "bridge" && isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<string>("server_base_url", { id: TRANSPORT });
  }
  if (await bridgeAvailable()) return bridgeBase();
  return null;
}

let healthCache: { ok: boolean; at: number } | null = null;

/** Is a bridge reachable? A remote server counts (desktop routes through
 *  it). Loopback probes are cached ~10s; a refused localhost port fails fast
 *  so the common no-bridge case costs one quick probe per burst. */
export async function bridgeAvailable(): Promise<boolean> {
  if (typeof window === "undefined") return false;
  if (isServerBacked()) return true;
  if (healthCache && Date.now() - healthCache.at < 10000) return healthCache.ok;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 1500);
    const res = await fetch(`${bridgeBase()}/health`, { signal: ctrl.signal });
    clearTimeout(t);
    const ok = res.ok;
    healthCache = { ok, at: Date.now() };
    return ok;
  } catch {
    healthCache = { ok: false, at: Date.now() };
    return false;
  }
}


// Ping used while the connection is marked lost: the same target this
// window's requests go to. Resolves when the backend answered (an app or
// auth error is still an answer — that is not a connection problem), throws
// when it did not or something other than Vicuna answered.
setConnectionProbe(async () => {
  if (viaServerCall()) {
    const { invoke } = await import("@tauri-apps/api/core");
    try {
      await invoke<any>("server_call", { id: TRANSPORT, path: "/invoke", body: { cmd: "server_info", args: {} }, timeoutMs: PROBE_TIMEOUT_MS });
    } catch (e) {
      if (isTransportError(e)) throw e;
    }
    return;
  }
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
  try {
    const res = await fetch(`${bridgeBase()}/health`, { signal: ctrl.signal });
    if (!res.ok) throw new Error(`health ${res.status}`);
    if (!isVicunaHealth(await res.json().catch(() => null))) throw new Error("health: not a Vicuna backend");
  } finally {
    clearTimeout(t);
  }
});

/** Long-poll timeout: the server holds the request until events arrive
 *  (or POLL_WAIT_MS passes), so output shows up at once instead of on the
 *  next tick — terminal echo needs this. */
const POLL_WAIT_MS = 15000;

/** Hard deadline of one long-poll, both transports (Tauri passes it to
 *  `server_call`; the browser aborts its own fetch), so a blackholed link
 *  fails within a bounded time instead of hanging forever. */
const POLL_DEADLINE_MS = POLL_WAIT_MS + 10000;

async function pollOnce(id: string, signal: AbortSignal): Promise<any> {
  if (viaServerCall()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<any>("server_call", { id: TRANSPORT, path: `/poll/${id}?wait=${POLL_WAIT_MS}`, body: null, timeoutMs: POLL_DEADLINE_MS });
  }
  // own deadline, separate from the caller's clean cancellation (`signal`)
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, POLL_DEADLINE_MS);
  const onCancel = () => ctrl.abort();
  signal.addEventListener("abort", onCancel);
  try {
    const res = await fetch(`${bridgeBase()}/poll/${id}?wait=${POLL_WAIT_MS}`, { headers: bridgeHeaders(false), signal: ctrl.signal });
    if (!res.ok) throw new Error(res.status >= 502 && res.status <= 504 ? `HTTP ${res.status}` : `poll ${res.status}`);
    return await res.json();
  } catch (e) {
    if (timedOut) throw new Error("poll did not answer in time");
    throw e;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", onCancel);
  }
}

/** Poll-based stand-in for a Tauri Channel. The bridge queues events per
 *  channel id; this drains them into onmessage via back-to-back long-polls.
 *  Polls never overlap. */
export class BridgeChannel {
  readonly id: string;
  onmessage: ((ev: any) => void) | null = null;
  /** Fired when the server reports this reader queue no longer exists (ended
   *  or reaped while the laptop slept). The channel stops itself first. */
  onGone: (() => void) | null = null;
  /** Fired when a poll succeeds after a transport error or a long clock jump
   *  (e.g. laptop lid sleep), meaning events may have been lost in transit. */
  onGap: (() => void) | null = null;
  private stopped = false;
  private failures = 0;
  private hadFailure = false;
  private inFlight = false;
  private abortCtrl: AbortController | null = null;
  /** consecutive transport failures (no answer); any answer resets it */
  private transportStreak = 0;
  private readonly marksStale: boolean;

  /** `id` reattaches to an existing server-side channel (a Work turn that
   *  kept running while this window was closed); omitted = a new channel.
   *  `marksStale: false` (terminals) keeps a channel that gives up from
   *  asking the whole window to reload. */
  constructor(id?: string, opts: { marksStale?: boolean } = {}) {
    this.id = id ?? crypto.randomUUID();
    this.marksStale = opts.marksStale ?? true;
    void this.longPollLoop();
  }

  private async longPollLoop(): Promise<void> {
    while (!this.stopped) {
      const ok = await this.poll();
      // back off after a failure; on success poll again immediately
      if (!ok && !this.stopped) await new Promise((r) => setTimeout(r, 300));
    }
  }

  /** Marker object to splice into invoke args where Tauri takes a Channel. */
  marker(): { __bridge_channel: string } {
    return { __bridge_channel: this.id };
  }

  stop(): void {
    this.stopped = true;
    this.abortCtrl?.abort();
    this.abortCtrl = null;
  }

  private async poll(): Promise<boolean> {
    if (this.inFlight) return true;
    this.inFlight = true;
    const ctrl = new AbortController();
    this.abortCtrl = ctrl;
    const startedAt = Date.now();
    try {
      const j = await pollOnce(this.id, ctrl.signal);
      if (this.stopped) return true;
      const slept = Date.now() - startedAt > POLL_WAIT_MS + 15_000;
      const gap = this.hadFailure || slept;
      this.failures = 0;
      this.hadFailure = false;
      this.transportStreak = 0;
      reportTransportOk(startedAt);
      if (j?.gone === true) {
        this.stop();
        this.onGone?.();
        return true;
      }
      for (const ev of j?.events ?? []) {
        if (this.stopped) break;
        try {
          this.onmessage?.(ev);
        } catch (e) {
          console.error("bridge event handler failed:", e);
        }
      }
      if (gap && !this.stopped) this.onGap?.();
      return true;
    } catch (e) {
      if (this.stopped) return true;
      this.hadFailure = true;
      // our own stop() aborts cleanly (handled above); the rest is either
      // no answer (transport) or an answered HTTP/auth/JSON error
      const transport = isTransportError(e);
      if (transport) this.transportStreak += 1;
      else {
        this.transportStreak = 0;
        reportTransportOk(startedAt);
      }
      // a transport streak marks the connection lost; any repeated failure
      // ends the stream with an error event instead of hanging. A remote
      // server gets more slack (network blips), ~15s instead of ~2s.
      this.failures += 1;
      if (this.transportStreak >= POLL_FAILS_FOR_LOST) reportTransportFailure();
      if (this.failures >= (isServerBacked() ? 40 : 10)) {
        this.stop();
        if (this.marksStale) reportStreamGaveUp(transport);
        else if (transport) reportTransportFailure();
        this.onmessage?.({
          type: "error",
          message: !transport
            ? `Live updates stopped: the server answered with an error (${String((e as any)?.message ?? e)}). Reload to catch up.`
            : isRemoteServer()
            ? "Lost the connection to the server mid-turn."
            : isServerBacked()
            ? "Lost the connection to Vicuna's local backend mid-turn."
            : "Bridge unreachable — is `cargo run --bin bridge` still running?"
        });
      }
      return false;
    } finally {
      if (this.abortCtrl === ctrl) this.abortCtrl = null;
      this.inFlight = false;
    }
  }
}

/** POST one command to the bridge (or the active remote server). Throws the
 *  backend's error string. */
export async function bridgeInvoke(cmd: string, args: Record<string, any>): Promise<any> {
  if (viaServerCall()) return await serverInvoke(cmd, args);
  let res: Response;
  const startedAt = Date.now();
  try {
    res = await fetch(`${bridgeBase()}/invoke`, {
      method: "POST",
      headers: bridgeHeaders(true),
      body: JSON.stringify({ cmd, args })
    });
  } catch (e) {
    reportTransportFailure();
    throw e;
  }
  if (res.status >= 502 && res.status <= 504) {
    reportTransportFailure();
    throw new Error(`bridge ${cmd} failed: HTTP ${res.status}`);
  }
  reportTransportOk(startedAt);
  if (res.status === 401)
    throw new Error("The Vicuna server refused the token. Open the URL `vicuna web` printed, or add #token=<output of `vicuna token`> to this address.");
  if (!res.ok) throw new Error(`bridge ${cmd} failed: HTTP ${res.status}`);
  const j = await res.json();
  if (!j.ok) throw new Error(j.error ?? `${cmd} failed`);
  return j.data ?? null;
}

/** Tauri invoke when shelled on This computer, the active server when one is
 *  picked, bridge POST when plain-browser-with-bridge, otherwise the classic
 *  desktop-needed error. Drop-in for non-streaming commands (same arg keys
 *  everywhere — the bridge speaks camelCase too). */
export async function invokeOrBridge<T>(cmd: string, args: Record<string, any>): Promise<T> {
  if (isTauriRuntime()) {
    if (isServerBacked() && !DESKTOP_CMDS.has(cmd)) return (await serverInvoke(cmd, args)) as T;
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<T>(cmd, args);
  }
  if (await bridgeAvailable()) return (await bridgeInvoke(cmd, args)) as T;
  throw new Error("This needs the Vicuna desktop app (or start `cargo run --bin bridge` for browser testing).");
}

// ---- server list (desktop) ----

export interface ServerInfo {
  id: string;
  url: string;
  name: string;
  lastUsed: number;
}

export async function listServers(): Promise<ServerInfo[]> {
  if (!isTauriRuntime()) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  return (await invoke<ServerInfo[]>("server_list")) ?? [];
}

/** Verify + save (`url` may carry `#token`; `name` sets a custom display name,
 *  `""` resets to host:port, `null`/`undefined` keeps existing or defaults). */
export async function connectServer(url: string, token: string, name?: string | null): Promise<ServerInfo> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<ServerInfo>("server_connect", { url, token: token || null, name: name ?? null });
}

export async function touchServer(id: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("server_touch", { id });
}

export async function removeServer(id: string): Promise<void> {
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("server_remove", { id });
}

/** Rename a saved server locally without reconnecting (`""` resets to host:port). */
export async function renameServer(id: string, name: string): Promise<ServerInfo> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<ServerInfo>("server_rename", { id, name });
}

/** One cross-host search hit, shaped for the Cmd+P palette (no message bodies). */
export interface ServerChatHit {
  id: string;
  title: string;
  snippet: string;
  updatedAt: number;
  mode: string;
  workspace: string | null;
}

/** One cross-host search result: the rows, plus `degraded` when the server
 *  runs an older Vicuna without `server_search_chats` and the list was
 *  searched from its `chats_load` payload instead. */
export interface ServerSearchResult {
  hits: ServerChatHit[];
  degraded: boolean;
}

/** `chats_load` payloads cached per server for a short while: the fallback
 *  below downloads every session, and the palette queries on each keystroke. */
const loadedChatsCache = new Map<string, { at: number; chats: LoadedChat[] }>();
const loadedChatsInFlight = new Map<string, Promise<LoadedChat[]>>();
const LOADED_CHATS_TTL = 30_000;

async function loadServerChats(invoke: any, id: string): Promise<LoadedChat[]> {
  const hit = loadedChatsCache.get(id);
  if (hit && Date.now() - hit.at < LOADED_CHATS_TTL) return hit.chats;
  const running = loadedChatsInFlight.get(id);
  if (running) return running;
  const p = (async () => {
    try {
      const r = await invoke("server_call", {
        id,
        path: "/invoke",
        body: { cmd: "chats_load", args: {} },
        timeoutMs: 20_000
      });
      if (!r?.ok) throw new Error(r?.error ?? "could not load that server's sessions");
      const chats = (r.data ?? []) as LoadedChat[];
      loadedChatsCache.set(id, { at: Date.now(), chats });
      return chats;
    } finally {
      loadedChatsInFlight.delete(id);
    }
  })();
  loadedChatsInFlight.set(id, p);
  return p;
}

/** Search a connected server's sessions (title/id/message text, plus the
 *  chats named by `ids` for a pasted link). Desktop only: other windows are
 *  the only place a server's chats are not already loaded.
 *
 *  A server whose `vicuna serve` predates `server_search_chats` still answers
 *  `chats_load`, so the same search runs over that payload locally and the
 *  result is flagged `degraded` (works, just slower + a stale list). */
export async function searchServerChats(
  id: string,
  query: string,
  ids: string[],
  limit = 6
): Promise<ServerSearchResult> {
  if (!isTauriRuntime()) return { hits: [], degraded: false };
  const { invoke } = await import("@tauri-apps/api/core");
  const r = await invoke<any>("server_call", {
    id,
    path: "/invoke",
    body: { cmd: "server_search_chats", args: { query, ids, limit } },
    timeoutMs: 5000
  });
  if (r?.ok) return { hits: (r.data ?? []) as ServerChatHit[], degraded: false };
  const err = String(r?.error ?? "search failed on the server");
  if (!/unknown (bridge )?command/i.test(err)) throw new Error(err);
  // the old server has no such command — search its session list instead
  const chats = await loadServerChats(invoke, id);
  return { hits: searchLoadedChats(chats, query, ids, limit), degraded: true };
}

/** Raise the window that owns a host (a server's own window, or the main
 *  window for This computer) and open `chatId` there. */
export async function openChatInWindow(serverId: string | null, chatId: string): Promise<void> {
  if (!isTauriRuntime()) throw new Error("Opening a session on another host needs the desktop app.");
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("open_chat_window", { serverId, chatId, title: null });
}
