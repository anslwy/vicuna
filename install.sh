#!/bin/sh
set -eu

REPO="${VICUNA_REPO:-anslwy/vicuna}"
TAG="${1:-${VICUNA_VERSION:-}}"
OS="$(uname -s)"
ARCH="$(uname -m)"

for cmd in curl grep mktemp; do
  if ! command -v "$cmd" >/dev/null 2>&1; then
    echo "Error: missing required command: $cmd" >&2
    exit 1
  fi
done

find_asset_url() {
  api_url="$1"
  pattern="$2"
  curl -fsSL "$api_url" 2>/dev/null \
    | grep -Eo "https://github\\.com/${REPO}/releases/download/[^\"]+${pattern}" \
    | head -n 1 || true
}

resolve_asset_url() {
  pattern="$1"
  url=""
  if [ -n "$TAG" ]; then
    url="$(find_asset_url "https://api.github.com/repos/${REPO}/releases/tags/${TAG}" "$pattern")"
  else
    url="$(find_asset_url "https://api.github.com/repos/${REPO}/releases/latest" "$pattern")"
    if [ -z "$url" ]; then
      url="$(find_asset_url "https://api.github.com/repos/${REPO}/releases?per_page=5" "$pattern")"
    fi
  fi
  printf '%s' "$url"
}

# AppImages (type 2) carry the magic "AI\002" at byte offset 8.
is_appimage() {
  [ -f "$1" ] && [ "$(od -An -c -j 8 -N 3 "$1" 2>/dev/null | tr -d ' ')" = 'AI002' ]
}

TMP_DIR="$(mktemp -d)"
MOUNT_DIR=""
STAGE=""
cleanup() {
  if [ -n "$STAGE" ]; then
    rm -f "$STAGE"
  fi
  if [ -n "$MOUNT_DIR" ] && [ -d "$MOUNT_DIR" ]; then
    hdiutil detach "$MOUNT_DIR" -quiet >/dev/null 2>&1 || true
  fi
  rm -rf "$TMP_DIR"
}
trap cleanup EXIT INT TERM

install_macos() {
  for cmd in hdiutil ditto; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      echo "Error: missing required command: $cmd" >&2
      exit 1
    fi
  done

  dmg_url="$(resolve_asset_url '\.dmg')"
  if [ -z "$dmg_url" ]; then
    echo "Error: could not find a macOS .dmg release asset for ${REPO}${TAG:+ ($TAG)}." >&2
    exit 1
  fi

  dmg_path="$TMP_DIR/Vicuna.dmg"
  echo "Downloading $dmg_url..."
  curl -fL --progress-bar "$dmg_url" -o "$dmg_path"

  MOUNT_DIR="$TMP_DIR/mnt"
  mkdir -p "$MOUNT_DIR"
  hdiutil attach "$dmg_path" -nobrowse -readonly -mountpoint "$MOUNT_DIR" -quiet

  app_src="$MOUNT_DIR/Vicuna.app"
  if [ ! -d "$app_src" ]; then
    app_src="$(find "$MOUNT_DIR" -maxdepth 2 -name "*.app" -type d | head -n 1 || true)"
  fi
  if [ -z "$app_src" ] || [ ! -d "$app_src" ]; then
    echo "Error: Vicuna.app not found inside DMG." >&2
    exit 1
  fi

  install_dir="${VICUNA_INSTALL_DIR:-/Applications}"
  if [ ! -w "$install_dir" ]; then
    install_dir="$HOME/Applications"
    mkdir -p "$install_dir"
  fi

  app_dest="$install_dir/Vicuna.app"
  echo "Installing to $app_dest..."
  rm -rf "$app_dest"
  ditto "$app_src" "$app_dest"

  if xattr -p com.apple.quarantine "$app_dest" >/dev/null 2>&1; then
    xattr -dr com.apple.quarantine "$app_dest" 2>/dev/null || true
  fi

  echo "Installed Vicuna to $app_dest"
  echo "You can now open Vicuna from Applications or Spotlight."
}

install_linux() {
  case "$ARCH" in
    x86_64|amd64) ;;
    *)
      echo "Error: unsupported Linux architecture '$ARCH' (only x86_64/amd64 builds are published)." >&2
      exit 1
      ;;
  esac

  format="${VICUNA_LINUX_FORMAT:-appimage}"
  case "$format" in
    deb)
      deb_url="$(resolve_asset_url '_amd64\.deb')"
      if [ -z "$deb_url" ]; then
        echo "Error: could not find a Linux .deb release asset for ${REPO}${TAG:+ ($TAG)}." >&2
        exit 1
      fi
      deb_path="$TMP_DIR/vicuna_amd64.deb"
      echo "Downloading $deb_url..."
      curl -fL --progress-bar "$deb_url" -o "$deb_path"
      if command -v apt-get >/dev/null 2>&1; then
        sudo apt-get install -y "$deb_path"
      else
        sudo dpkg -i "$deb_path"
      fi
      echo "Installed Vicuna (.deb) as /usr/bin/vicuna."
      # `vicuna` on PATH may be the headless CLI (scripts/install-cli.sh,
      # ~/.local/bin usually comes first), so name the desktop app exactly.
      resolved="$(command -v vicuna 2>/dev/null || true)"
      if [ -n "$resolved" ] && [ "$resolved" != "/usr/bin/vicuna" ]; then
        echo "Note: 'vicuna' on your PATH is $resolved (likely the Vicuna CLI), not the desktop app."
      fi
      echo "Launch it from your app menu (Vicuna) or with: /usr/bin/vicuna"
      ;;
    appimage)
      appimage_url="$(resolve_asset_url '_amd64\.AppImage')"
      if [ -z "$appimage_url" ]; then
        echo "Error: could not find a Linux .AppImage release asset for ${REPO}${TAG:+ ($TAG)}." >&2
        exit 1
      fi
      # `vicuna` is reserved for the headless CLI (scripts/install-cli.sh
      # installs to the same ~/.local/bin); the desktop AppImage is
      # `vicuna-desktop`. Never write or delete `$install_dir/vicuna` here.
      install_dir="${VICUNA_INSTALL_DIR:-$HOME/.local/bin}"
      mkdir -p "$install_dir"
      app_dest="$install_dir/vicuna-desktop"
      if [ -d "$app_dest" ]; then
        echo "Error: $app_dest is a directory. Set VICUNA_INSTALL_DIR or remove it." >&2
        exit 1
      fi
      if [ -e "$app_dest" ] && ! is_appimage "$app_dest" && [ "${VICUNA_FORCE:-}" != "1" ]; then
        echo "Error: $app_dest exists and isn't a Vicuna AppImage. Set VICUNA_INSTALL_DIR, or VICUNA_FORCE=1 to replace it." >&2
        exit 1
      fi
      echo "Downloading $appimage_url..."
      curl -fL --progress-bar "$appimage_url" -o "$TMP_DIR/Vicuna.AppImage"
      if ! is_appimage "$TMP_DIR/Vicuna.AppImage"; then
        echo "Error: downloaded file is not an AppImage; nothing was changed." >&2
        exit 1
      fi
      # Stage beside the target, then rename: same filesystem, so the swap is
      # atomic and a failed copy leaves the previous install untouched.
      STAGE="$install_dir/.vicuna-desktop.new.$$"
      cp "$TMP_DIR/Vicuna.AppImage" "$STAGE"
      chmod 755 "$STAGE"
      mv -f "$STAGE" "$app_dest"
      STAGE=""
      echo "Installed Vicuna to $app_dest"

      legacy="$install_dir/vicuna"
      if [ -e "$legacy" ] && is_appimage "$legacy"; then
        echo "Note: $legacy is an older Vicuna desktop AppImage; it was left in place."
        echo "      Remove it (rm \"$legacy\") to free 'vicuna' for the Vicuna CLI."
      fi

      if [ "$(command -v vicuna-desktop 2>/dev/null || true)" = "$app_dest" ]; then
        echo "Launch it with: vicuna-desktop"
      else
        case ":${PATH:-}:" in
          *":$install_dir:"*) echo "Launch it with: $app_dest" ;;
          *) echo "Add $install_dir to your PATH, then launch it with: vicuna-desktop (or run $app_dest)" ;;
        esac
      fi
      ;;
    *)
      echo "Error: unknown VICUNA_LINUX_FORMAT '$format' (expected 'appimage' or 'deb')." >&2
      exit 1
      ;;
  esac
}

case "$OS" in
  Darwin) install_macos ;;
  Linux) install_linux ;;
  *)
    echo "Error: unsupported OS '$OS'. On Windows, use install.ps1 in PowerShell." >&2
    exit 1
    ;;
esac
