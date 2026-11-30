use std::time::Duration;

// Terminal-PATH helpers shared by the shell, terminals and the Work engines.
// (The desktop no longer installs a `vicuna` launcher: the `vicuna` CLI is the
// optional headless server, installed with scripts/install-cli.sh.)

/// PATH entries of this process. GUI apps launched from Finder get a sparse
/// system PATH, so this alone misses user bins like `~/.local/bin` — every
/// consumer below works off `cli_all_path_dirs` (process + login shell).
pub(crate) fn cli_path_dirs() -> Vec<std::path::PathBuf> {
    let sep = if cfg!(windows) { ';' } else { ':' };
    std::env::var("PATH")
        .unwrap_or_default()
        .split(sep)
        .filter(|s| !s.trim().is_empty())
        .map(std::path::PathBuf::from)
        .collect()
}

/// Pick the user's Unix shell: `$SHELL` if set and present on disk, otherwise
/// the first available shell on the platform (macOS prefers zsh; Linux and
/// containers often have bash or only sh).
#[cfg(not(windows))]
pub(crate) fn default_unix_shell() -> String {
    if let Ok(s) = std::env::var("SHELL") {
        let trimmed = s.trim();
        if !trimmed.is_empty() && std::path::Path::new(trimmed).is_file() {
            return trimmed.to_string();
        }
    }
    #[cfg(target_os = "macos")]
    let candidates = ["/bin/zsh", "/bin/bash", "/bin/sh"];
    #[cfg(not(target_os = "macos"))]
    let candidates = ["/bin/bash", "/usr/bin/bash", "/bin/zsh", "/usr/bin/zsh", "/bin/sh"];
    for c in candidates {
        if std::path::Path::new(c).is_file() {
            return c.to_string();
        }
    }
    "/bin/sh".to_string()
}

/// PATH as the user's terminal sees it: probe `$SHELL -l` (profiles
/// sourced). Best-effort with a short timeout — a slow/broken profile must
/// never hang Settings. Windows doesn't need this (the registry check in
/// `cli_on_path_in` covers it).
#[cfg(not(windows))]
pub(crate) async fn cli_shell_path_dirs() -> Vec<std::path::PathBuf> {
    let shell = default_unix_shell();
    let out = tokio::time::timeout(
        Duration::from_secs(3),
        tokio::process::Command::new(&shell)
            .args(["-l", "-c", "echo $PATH"])
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::null())
            .output(),
    )
    .await;
    let Ok(Ok(out)) = out else { return Vec::new() };
    if !out.status.success() {
        return Vec::new();
    }
    // profiles may print noise above: the PATH is the last non-empty line
    let text = String::from_utf8_lossy(&out.stdout);
    let line = text
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .last()
        .unwrap_or("");
    line
        .split(':')
        .filter(|s| !s.trim().is_empty())
        .map(std::path::PathBuf::from)
        .collect()
}

/// Effective search path: process dirs first, then login-shell extras.
pub(crate) fn cli_all_path_dirs(shell_dirs: &[std::path::PathBuf]) -> Vec<std::path::PathBuf> {
    let mut out = Vec::new();
    for d in cli_path_dirs().iter().chain(shell_dirs) {
        if !out.iter().any(|e| e == d) {
            out.push(d.clone());
        }
    }
    out
}
