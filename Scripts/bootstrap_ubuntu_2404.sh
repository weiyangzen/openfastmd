#!/usr/bin/env bash
# Provision an Ubuntu 24.04 runner (utm-ubuntu2404-arm64, or ci-linux-x64) for the Ubuntu and web cells.
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"

[[ $EUID -ne 0 ]] || fm_die "Run this as the regular Ubuntu developer account; it will request sudo when needed."
fm_require_ubuntu_2404 "This bootstrapper"

sudo apt-get update
sudo apt-get install -y build-essential curl file git libayatana-appindicator3-dev libglib2.0-dev libgtk-3-dev \
  libssl-dev libwebkit2gtk-4.1-dev libxdo-dev librsvg2-dev nautilus pkg-config python3 webkit2gtk-driver wget

if ! command -v rustup >/dev/null 2>&1; then
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y --profile minimal
fi
# shellcheck disable=SC1091
source "$HOME/.cargo/env"
rustup default stable

if ! command -v node >/dev/null 2>&1 || ! node --version | grep -Eq '^v24\.'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi

npm --prefix "$FM_ROOT/ui" ci
npm --prefix "$FM_ROOT/apps/desktop-tauri" ci

echo "Ubuntu 24.04 setup complete. Run Scripts/verify_ubuntu.sh in GNOME Wayland, then repeat in GNOME on Xorg."
