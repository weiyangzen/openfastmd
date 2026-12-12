#!/usr/bin/env bash
# Provision the mac-host runner (Scripts/build_matrix.sh builds its macOS, iOS and Android cells).
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"

fm_require_darwin "This bootstrapper (mac-host)"
command -v brew >/dev/null 2>&1 || fm_die "Homebrew is required. Install it from https://brew.sh first."

fm_step "Installing host toolchains"
brew install rustup openjdk@17 node@24
brew install --cask utm
"$(brew --prefix rustup)/bin/rustup" default stable

fm_env_macos
[[ -x $ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager ]] ||
  fm_die "Android SDK command-line tools were not found at $ANDROID_HOME. Install Android Studio and its SDK Command-line Tools, then rerun."

fm_step "Installing FastMD Android SDK packages"
set +o pipefail
yes | sdkmanager --licenses >/dev/null
license_status=${PIPESTATUS[1]}
set -o pipefail
[[ $license_status -eq 0 ]] || fm_die "Unable to accept Android SDK licenses."
# shellcheck disable=SC2086 # the package list is whitespace separated on purpose
sdkmanager $FM_ANDROID_SDK_PACKAGES

fm_step "Creating Android emulators when absent"
fm_avd_exists fastmd-api-27 ||
  echo "no" | avdmanager create avd --force --name fastmd-api-27 --package "system-images;android-27;google_apis;arm64-v8a" --device "pixel_2"
fm_avd_exists fastmd-api-35 ||
  echo "no" | avdmanager create avd --force --name fastmd-api-35 --package "system-images;android-35;google_apis;arm64-v8a" --device "pixel_7"

fm_step "Installing JavaScript dependencies"
npm --prefix "$FM_ROOT/ui" ci
npm --prefix "$FM_ROOT/apps/desktop-tauri" ci
(cd "$FM_ROOT" && npm ci)

echo "Host bootstrap complete. Copy .envrc.example to .envrc (or export its variables from your shell profile), then run Scripts/verify_host_macos.sh."
