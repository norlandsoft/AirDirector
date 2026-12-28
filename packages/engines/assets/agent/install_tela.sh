#!/usr/bin/env bash
# Idempotent Tela (sfumato-ai/tela) installer for AutoDL Linux x86_64 GPU nodes.
# Installs into /opt/tela by default (system disk -> persists in saved AutoDL images)
# and verifies zero-copy model discovery against /root/autodl-fs/models.
set -euo pipefail

REPO="sfumato-ai/tela"
VERSION="${TELA_VERSION:-latest}"
INSTALL_DIR="${TELA_INSTALL_DIR:-/opt/tela}"
INSTALL_DIR="${INSTALL_DIR%/}"
MODELS_DIR="${TELA_MODELS_DIR:-}"
REQUESTED_CUDA="${TELA_CUDA:-}"
FORCE_REINSTALL="${TELA_FORCE_REINSTALL:-0}"

if [ -z "$MODELS_DIR" ]; then
  if [ -d /root/autodl-fs/models ]; then
    MODELS_DIR="/root/autodl-fs/models"
  elif [ -d /root/ComfyUI/models ]; then
    MODELS_DIR="$(readlink -f /root/ComfyUI/models 2>/dev/null || echo /root/ComfyUI/models)"
  else
    MODELS_DIR="$HOME/.tela/models"
  fi
fi

os="$(uname -s)"
if [ "$os" != "Linux" ]; then
  echo "[error] unsupported OS '$os' (Linux x86_64 required)" >&2
  exit 1
fi

arch="$(uname -m)"
if [ "$arch" != "x86_64" ] && [ "$arch" != "amd64" ]; then
  echo "[error] unsupported architecture '$arch' (x86_64 required for prebuilt fatbins)" >&2
  exit 1
fi

resolve_latest_tag() {
  local api_url="https://api.github.com/repos/$REPO/releases/latest"
  local tag=""
  if command -v curl >/dev/null 2>&1; then
    tag="$(curl -fsSL --connect-timeout 10 --max-time 20 "$api_url" 2>/dev/null \
      | sed -nE 's/.*"tag_name"[[:space:]]*:[[:space:]]*"([^"]+)".*/\1/p' | head -n 1 || true)"
    if [ -z "$tag" ]; then
      tag="$(curl -fsSLI --connect-timeout 10 --max-time 20 -o /dev/null -w '%{url_effective}' \
        "https://github.com/$REPO/releases/latest" 2>/dev/null \
        | sed -nE 's#.*/tag/([^/?]+).*#\1#p' | head -n 1 || true)"
    fi
  fi
  [ -n "$tag" ] && printf '%s\n' "$tag"
}

RESOLVED_VERSION="$VERSION"
if [ "$VERSION" = "latest" ]; then
  if latest_tag="$(resolve_latest_tag)"; then
    RESOLVED_VERSION="$latest_tag"
    echo "[latest] resolved $REPO latest release -> $RESOLVED_VERSION"
  else
    echo "[warn] could not resolve latest tag ahead of time; will download /releases/latest directly"
  fi
fi

TELA_BIN="$INSTALL_DIR/bin/tela"
if [ "$FORCE_REINSTALL" != "1" ] && [ -x "$TELA_BIN" ]; then
  INSTALLED_VER="$("$TELA_BIN" --version 2>/dev/null | head -n 1 || true)"
  WANT_VER="${RESOLVED_VERSION#v}"
  if [ "$RESOLVED_VERSION" != "latest" ] && printf '%s' "$INSTALLED_VER" | grep -qF "$WANT_VER"; then
    echo "[skip] tela already matches target ($RESOLVED_VERSION): $INSTALLED_VER"
    if [ -d "$MODELS_DIR" ]; then
      "$TELA_BIN" doctor --json --models "$MODELS_DIR" || true
    else
      "$TELA_BIN" doctor --json || true
    fi
    exit 0
  fi
  echo "[replace] installed tela ($INSTALLED_VER) != target ($RESOLVED_VERSION), upgrading binary..."
fi

detect_driver_cuda() {
  command -v nvidia-smi >/dev/null 2>&1 || return 1
  local smi_out cuda_ver
  smi_out="$(nvidia-smi 2>/dev/null || true)"
  cuda_ver="$(printf '%s\n' "$smi_out" | sed -nE 's/.*CUDA (UMD )?Version:[[:space:]]*([0-9]+\.[0-9]+).*/\2/p' | head -n 1)"
  [ -n "$cuda_ver" ] || return 1
  printf '%s\n' "$cuda_ver"
}

if [ -n "$REQUESTED_CUDA" ]; then
  case "$REQUESTED_CUDA" in
    cu134|cu128) CUDA_VARIANT="$REQUESTED_CUDA" ;;
    *) echo "[error] invalid TELA_CUDA='$REQUESTED_CUDA' (expected cu134 or cu128)" >&2; exit 1 ;;
  esac
else
  if driver_cuda="$(detect_driver_cuda)"; then
    driver_major="${driver_cuda%%.*}"
    if [ "${driver_major:-0}" -ge 13 ]; then
      CUDA_VARIANT="cu134"
      echo "[cuda] detected driver CUDA $driver_cuda -> cu134 (Blackwell L2 hints ON)"
    else
      CUDA_VARIANT="cu128"
      echo "[cuda] detected driver CUDA $driver_cuda -> cu128"
    fi
  else
    CUDA_VARIANT="cu128"
    echo "[cuda] nvidia-smi unavailable -> defaulting to cu128"
  fi
fi

ASSET="tela-linux-x86_64-${CUDA_VARIANT}.tar.gz"
case "$RESOLVED_VERSION" in
  latest) BASE_URL="https://github.com/$REPO/releases/latest/download/$ASSET" ;;
  v*)     BASE_URL="https://github.com/$REPO/releases/download/$RESOLVED_VERSION/$ASSET" ;;
  *)      BASE_URL="https://github.com/$REPO/releases/download/v$RESOLVED_VERSION/$ASSET" ;;
esac

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
ARCHIVE="$TMP_DIR/$ASSET"

# Try fast China GitHub mirrors without academic proxy first, then direct GitHub (with /etc/network_turbo if available).
# Use --speed-limit so a stalled ~50KB/s connection fails over promptly to the next mirror.
MIRROR_URLS=(
  "https://gh-proxy.com/$BASE_URL"
  "https://gh-proxy.org/$BASE_URL"
)

ok=0
for url in "${MIRROR_URLS[@]}"; do
  echo "[download] $ASSET <- $url"
  rm -f "$ARCHIVE"
  if command -v curl >/dev/null 2>&1; then
    if env -u http_proxy -u https_proxy -u all_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY \
       curl -fL --retry 2 --retry-delay 2 --connect-timeout 15 --speed-limit 150000 --speed-time 15 --max-time 600 -o "$ARCHIVE" "$url" \
       && tar -tzf "$ARCHIVE" >/dev/null 2>&1; then
      ok=1
      break
    fi
  elif command -v wget >/dev/null 2>&1; then
    if env -u http_proxy -u https_proxy -u all_proxy -u HTTP_PROXY -u HTTPS_PROXY -u ALL_PROXY \
       wget -q --tries=2 --timeout=20 -O "$ARCHIVE" "$url" \
       && tar -tzf "$ARCHIVE" >/dev/null 2>&1; then
      ok=1
      break
    fi
  else
    echo "[error] curl or wget is required" >&2
    exit 1
  fi
  echo "[warn] mirror download or archive verification failed, trying next source..."
done

if [ "$ok" != "1" ]; then
  if [ -f /etc/network_turbo ]; then
    # shellcheck disable=SC1091
    . /etc/network_turbo >/dev/null 2>&1 || true
  fi
  echo "[download] $ASSET <- $BASE_URL"
  rm -f "$ARCHIVE"
  if command -v curl >/dev/null 2>&1; then
    if curl -fL --retry 3 --retry-delay 2 --connect-timeout 20 --speed-limit 100000 --speed-time 20 --max-time 600 -o "$ARCHIVE" "$BASE_URL" \
       && tar -tzf "$ARCHIVE" >/dev/null 2>&1; then
      ok=1
    fi
  elif command -v wget >/dev/null 2>&1; then
    if wget -q --tries=3 --timeout=25 -O "$ARCHIVE" "$BASE_URL" \
       && tar -tzf "$ARCHIVE" >/dev/null 2>&1; then
      ok=1
    fi
  fi
fi

if [ "$ok" != "1" ]; then
  echo "[error] failed to download $ASSET from all mirrors" >&2
  exit 1
fi

mkdir -p "$INSTALL_DIR"
rm -f "$TELA_BIN"
tar -xzf "$ARCHIVE" -C "$INSTALL_DIR"

if [ ! -x "$TELA_BIN" ]; then
  echo "[error] missing executable $TELA_BIN after extraction" >&2
  exit 1
fi

# Convenience symlink on PATH when /usr/local/bin is writable
if [ -d /usr/local/bin ] && [ -w /usr/local/bin ] && [ "$INSTALL_DIR" != "/usr/local" ]; then
  ln -sf "$TELA_BIN" /usr/local/bin/tela || true
fi

"$TELA_BIN" --help >/dev/null 2>&1 || {
  echo "[error] $TELA_BIN failed --help self-check" >&2
  exit 1
}

echo "[done] installed tela to $TELA_BIN"
"$TELA_BIN" --version 2>/dev/null || true
if [ -d "$MODELS_DIR" ]; then
  "$TELA_BIN" doctor --json --models "$MODELS_DIR" || true
else
  "$TELA_BIN" doctor --json || true
fi
