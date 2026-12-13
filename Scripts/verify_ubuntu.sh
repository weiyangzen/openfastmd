#!/usr/bin/env bash
# Verify the physical Ubuntu 24.04 runner (ci-linux-x64) inside a GNOME session (Wayland, then X11), then run its desktop checks.
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"

fm_require_ubuntu_2404 "FastMD Ubuntu validation"
[[ ${XDG_CURRENT_DESKTOP:-} == *GNOME* ]] || fm_die "FastMD Ubuntu validation requires a GNOME session; found ${XDG_CURRENT_DESKTOP:-unset}."
fm_require_cmds git cargo rustc node npm pkg-config nautilus
fm_require_node_major 24
for pkg in gtk+-3.0 webkit2gtk-4.1; do
  pkg-config --exists "$pkg" || fm_die "Missing required pkg-config package: $pkg. Run Scripts/bootstrap_ubuntu_2404.sh."
done
[[ -n ${WAYLAND_DISPLAY:-} || -n ${DISPLAY:-} ]] || fm_die "Run this inside a graphical GNOME Wayland or X11 session."

fm_step "Toolchain versions"
rustc --version
cargo --version
node --version
npm --version
nautilus --version
printf 'Session: %s\n' "${XDG_SESSION_TYPE:-unknown}"

fm_step "Desktop source checks"
cargo check --manifest-path "$FM_ROOT/Cargo.toml"
cargo test --manifest-path "$FM_ROOT/Cargo.toml" -p fastmd-contracts -p fastmd-core -p fastmd-render -p fastmd-platform-linux-nautilus
npm --prefix "$FM_ROOT/ui" ci
npm --prefix "$FM_ROOT/ui" run test:desktop-shell-integration
npm --prefix "$FM_ROOT/apps/desktop-tauri" ci
npm --prefix "$FM_ROOT/apps/desktop-tauri" run check

fm_step "Build matrix plan for this runner"
bash "$FM_ROOT/Scripts/build_matrix.sh" --dry-run --all --runner "$(fm_current_runner)"

echo "Ubuntu 24.04 build/test checks passed. Perform the Nautilus selection + Space validation in Docs/Development_Environments.md."
