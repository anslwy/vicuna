#!/bin/sh
# Install the `vicuna` CLI (the optional headless server) from a GitHub release.
#
#   curl -fsSL https://github.com/vicuna-app/vicuna/releases/latest/download/install-cli.sh | sh
#   vicuna serve --tailscale
#
# Env: VICUNA_VERSION=0.0.12 (default: latest release), VICUNA_INSTALL_DIR
# (default ~/.local/bin), VICUNA_FORCE=1 to replace a foreign `vicuna`.
# No sudo: everything lands in your home folder.
set -eu

REPO="vicuna-app/vicuna"
DIR="${VICUNA_INSTALL_DIR:-$HOME/.local/bin}"

say() { printf '%s\n' "$*"; }
die() { printf 'vicuna install: %s\n' "$*" >&2; exit 1; }

os=$(uname -s)
arch=$(uname -m)
case "$os" in
  Linux)
    case "$arch" in
      x86_64 | amd64) target="linux-x86_64" ;;
      aarch64 | arm64) target="linux-aarch64" ;;
      *) die "unsupported Linux architecture: $arch" ;;
    esac ;;
  Darwin) target="macos-universal" ;;
  *) die "unsupported OS: $os (Linux and macOS are supported)" ;;
esac

if [ -n "${VICUNA_DOWNLOAD_BASE:-}" ]; then
  base="$VICUNA_DOWNLOAD_BASE"   # tests / mirrors
elif [ -n "${VICUNA_VERSION:-}" ]; then
  base="https://github.com/$REPO/releases/download/v${VICUNA_VERSION#v}"
else
  base="https://github.com/$REPO/releases/latest/download"
fi
asset="vicuna-$target.tar.gz"

if command -v curl >/dev/null 2>&1; then
  fetch() { curl -fsSL "$1" -o "$2"; }
elif command -v wget >/dev/null 2>&1; then
  fetch() { wget -q "$1" -O "$2"; }
else
  die "need curl or wget"
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT INT TERM

say "Downloading $asset ..."
fetch "$base/$asset" "$tmp/$asset" || die "no $target build in this release yet ($base/$asset). Supported: linux-x86_64, linux-aarch64, macos-universal."
if fetch "$base/$asset.sha256" "$tmp/$asset.sha256" 2>/dev/null; then
  want=$(cut -d' ' -f1 < "$tmp/$asset.sha256")
  if command -v sha256sum >/dev/null 2>&1; then
    got=$(sha256sum "$tmp/$asset" | cut -d' ' -f1)
  else
    got=$(shasum -a 256 "$tmp/$asset" | cut -d' ' -f1)
  fi
  [ "$want" = "$got" ] || die "checksum mismatch for $asset"
fi
tar -xzf "$tmp/$asset" -C "$tmp"
[ -f "$tmp/vicuna" ] || die "archive has no vicuna binary"

mkdir -p "$DIR"
dest="$DIR/vicuna"
if [ -e "$dest" ] && [ "${VICUNA_FORCE:-}" != "1" ]; then
  # ours: an earlier vicuna binary, or the old desktop launcher script
  if [ -f "$dest" ] && [ "$(od -An -c -j 8 -N 3 "$dest" 2>/dev/null | tr -d ' ')" = 'AI002' ]; then
    # an AppImage (older desktop installs used this name). Don't run it to
    # probe --version (that launches the GUI) and never replace it here.
    die "$dest is an AppImage (older Vicuna desktop installs used this name), so it was left alone. The desktop app now installs as vicuna-desktop (rerun install.sh). If $dest is that old desktop app, move it aside yourself (mv \"$dest\" \"$dest.old\") and run this again, or set VICUNA_INSTALL_DIR."
  fi
  if grep -q "Installed by Vicuna" "$dest" 2>/dev/null; then
    say "Replacing the old Vicuna launcher at $dest (the desktop app no longer installs one; this CLI is the headless server)."
  elif "$dest" --version 2>/dev/null | grep -q '^vicuna '; then
    :
  elif "$dest" --version 2>&1 | grep -q 'GLIBC_' && LC_ALL=C tr -cd ' -~\n' < "$dest" 2>/dev/null | grep -q 'vicuna-cli/'; then
    say "Replacing an earlier incompatible Vicuna binary at $dest."
  else
    die "$dest exists and isn't Vicuna's. Set VICUNA_INSTALL_DIR, or VICUNA_FORCE=1 to replace it."
  fi
fi
install -m 755 "$tmp/vicuna" "$dest" 2>/dev/null || { cp "$tmp/vicuna" "$dest" && chmod 755 "$dest"; }

# The pinned live-browser engine (`lb` + its web UI) for the Browser tab.
# `vicuna serve` looks for it in <prefix>/share/vicuna/lb-sidecar, so the
# server runs the lb it was released with, not whatever `lb` is on PATH.
share="$(cd "$DIR/.." && pwd)/share/vicuna"
if [ -d "$tmp/lb-sidecar" ]; then
  mkdir -p "$share"
  rm -rf "$share/lb-sidecar.new"
  cp -R "$tmp/lb-sidecar" "$share/lb-sidecar.new"
  # swap: a running lb keeps its open inode, the next start gets the new one
  rm -rf "$share/lb-sidecar"
  mv "$share/lb-sidecar.new" "$share/lb-sidecar"
fi

if [ "$os" = "Darwin" ]; then
  # unsigned download: drop the quarantine flag so Gatekeeper lets it run
  xattr -d com.apple.quarantine "$dest" 2>/dev/null || true
  [ -d "$share/lb-sidecar" ] && xattr -dr com.apple.quarantine "$share/lb-sidecar" 2>/dev/null || true
fi

ver=$("$dest" --version) || die "installed binary at $dest failed to run"
say "Installed $ver to $dest"
[ -f "$share/lb-sidecar/LB_VERSION" ] && say "Browser engine: lb $(cat "$share/lb-sidecar/LB_VERSION") in $share/lb-sidecar"
case ":$PATH:" in
  *":$DIR:"*) ;;
  *) say ""; say "Add it to your PATH (then open a new shell):"; say "  echo 'export PATH=\"$DIR:\$PATH\"' >> ~/.profile" ;;
esac
say ""
say "Next:"
say "  vicuna serve --tailscale        # run a server for the desktop app and browser UI"
say "  vicuna web                      # open the web UI in your browser (starts the server if needed)"
say "  vicuna install-service --tailscale   # keep it running in the background"
say "  vicuna status | start | stop | restart   # manage that background server"
say "  vicuna upgrade                  # install a newer release in place"
