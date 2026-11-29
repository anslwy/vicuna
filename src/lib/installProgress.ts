// Plugin install/upgrade progress, as reported by `plugin_install_status`
// (plugins.rs InstallJob). Pure helpers so the panel's text is node-tested.

export type InstallStatus = {
  phase: string;
  done: number;
  total: number | null;
  cancelled: boolean;
};

const mb = (n: number) => `${(n / (1024 * 1024)).toFixed(1)} MB`;

/** Fraction 0..1 of a download with a known size, else null (indeterminate). */
export function progressFraction(s: InstallStatus | null): number | null {
  if (!s || !s.total || !s.phase.startsWith("Downloading")) return null;
  return Math.min(1, Math.max(0, s.done / s.total));
}

/** "Downloading tool.gz · 12.0 / 64.0 MB (19%)", or just the phase. */
export function progressLabel(s: InstallStatus | null): string {
  if (!s) return "Starting…";
  if (!s.phase.startsWith("Downloading") || !s.done) return `${s.phase}…`;
  const f = progressFraction(s);
  return f === null
    ? `${s.phase} · ${mb(s.done)}`
    : `${s.phase} · ${mb(s.done)} / ${mb(s.total!)} (${Math.floor(f * 100)}%)`;
}

export function newJobId(): string {
  return `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}
