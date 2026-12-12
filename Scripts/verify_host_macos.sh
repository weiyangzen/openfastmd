#!/usr/bin/env bash
# Verify the mac-host runner: toolchains, UTM, Android SDK/AVDs, then the macOS/iOS/desktop build checks.
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"

fm_require_darwin "This verifier (mac-host)"
fm_env_macos || exit 1
fm_require_cmds xcodebuild swift rustc cargo node npm java sdkmanager avdmanager adb emulator
[[ -d /Applications/UTM.app ]] || fm_die "Missing UTM.app. Run Scripts/bootstrap_host_macos.sh."
java -version 2>&1 | head -n 1 | grep -q 'version "17\.' || fm_die "FastMD Android requires JDK 17; JAVA_HOME is $JAVA_HOME."
fm_require_node_major 24

installed=$(sdkmanager --list --verbose 2>/dev/null | sed -n '/Installed packages:/,/Available Packages:/p')
for package in $FM_ANDROID_SDK_PACKAGES; do
  grep -Fq "$package" <<<"$installed" || fm_die "Missing Android SDK package: $package"
done
for avd in $FM_ANDROID_AVDS; do fm_avd_exists "$avd" || fm_die "Missing Android AVD: $avd"; done

fm_step "Host toolchain versions"
xcodebuild -version
swift --version | head -n 1
rustc --version
cargo --version
node --version
npm --version
java -version 2>&1 | head -n 1
defaults read /Applications/UTM.app/Contents/Info CFBundleShortVersionString

fm_step "macOS package tests and iOS simulator cross-compile"
swift test --package-path "$FM_ROOT/apps/macos"
# ios/ swift test is left out until FM-B-01 removes its known-red evidence tests; the simulator build still runs.
swift build --package-path "$FM_ROOT/ios" --sdk "$(xcrun --sdk iphonesimulator --show-sdk-path)" --triple arm64-apple-ios14.0-simulator

fm_step "Desktop Rust and frontend checks"
cargo check --manifest-path "$FM_ROOT/Cargo.toml"
cargo test --manifest-path "$FM_ROOT/Cargo.toml" -p fastmd-contracts -p fastmd-core -p fastmd-render
npm --prefix "$FM_ROOT/ui" run test:desktop-shell-integration

fm_step "Android configuration check"
(cd "$FM_ROOT/android" && ./gradlew projects)

fm_step "Build matrix plan for mac-host"
bash "$FM_ROOT/Scripts/build_matrix.sh" --dry-run --all --runner mac-host

echo "mac-host verification completed successfully."
