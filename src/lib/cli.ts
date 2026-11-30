// vicuna:// deep-link helpers (desktop only). `vicuna://open?path=…` links
// (workspace links) still open a folder in the app; the `vicuna` terminal
// command no longer produces them — it is the headless server CLI.

import { isTauriRuntime } from "./ollama";

async function invokeCmd<T>(cmd: string, args: Record<string, any>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<T>(cmd, args);
}

/** Parse a `vicuna://open?path=…` deep link: percent-decoded absolute path,
 *  or null when the URL is not an open-path link (or is malformed). Pure —
 *  safe to unit-test without Tauri. */
export function extractOpenPath(urls: string[] | null): string | null {
  if (!urls?.length) return null;
  for (const u of urls) {
    const rest = u.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
    const m = rest.match(/^\/?open\/?\?path=([^#]*)/);
    if (!m) continue;
    try {
      const p = decodeURIComponent(m[1]).trim();
      if (p) return p;
    } catch {
      // malformed escape: ignore this URL
    }
  }
  return null;
}

/** Bring the main window forward (best-effort, desktop only). CLI links can
 *  arrive while the window hides in the tray. */
export async function focusAppWindow(): Promise<void> {
  if (!isTauriRuntime()) return;
  try {
    await invokeCmd<void>("show_main_window", {});
  } catch {
    // showing is best-effort (e.g. no window yet at launch)
  }
}
