#!/usr/bin/env bash
# Android emulator checks of the mac-host runner: debug build + unit tests once, then instrumentation tests
# serially on each AVD (default: API 27 floor and API 35 current). Pass AVD names to restrict the run.
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"
repo_root=$FM_ROOT

fm_require_darwin "This verifier (Android emulators on mac-host)"
command -v brew >/dev/null 2>&1 || fm_die "Homebrew is required. Run Scripts/bootstrap_host_macos.sh first."
fm_env_macos || exit 1
fm_require_cmds adb avdmanager emulator java
fm_require_node_major 24

if pgrep -f '[g]radlew.*connectedDebugAndroidTest|[g]radle-wrapper.*connectedDebugAndroidTest' >/dev/null; then
  fm_die "Another connected Android test is already running. Wait for it before starting this verifier."
fi

avds=("$@")
# shellcheck disable=SC2206 # FM_ANDROID_AVDS is a whitespace separated list
[[ ${#avds[@]} -gt 0 ]] || avds=($FM_ANDROID_AVDS)
for avd in "${avds[@]}"; do
  fm_avd_exists "$avd" || fm_die "Missing Android AVD: ${avd}. Run Scripts/bootstrap_host_macos.sh first."
done

adb start-server >/dev/null

active_emulator_serials() {
  adb devices | awk 'NR > 1 && $1 ~ /^emulator-/ && $2 == "device" { print $1 }'
}

read_active_emulator_serials() {
  active_serials=()
  while IFS= read -r serial; do
    if [[ -n "${serial}" ]]; then
      active_serials+=("${serial}")
    fi
  done < <(active_emulator_serials)
}

shutdown_emulator() {
  local serial="$1"
  adb -s "${serial}" emu kill >/dev/null 2>&1 || true
  for _ in {1..30}; do
    if ! adb devices | awk -v candidate="${serial}" 'NR > 1 && $1 == candidate && $2 == "device" { found=1 } END { exit(found ? 0 : 1) }'; then
      return
    fi
    sleep 1
  done
}

started_serial=""
cleanup() {
  if [[ -n "${started_serial}" ]]; then
    shutdown_emulator "${started_serial}"
  fi
}
trap cleanup EXIT

echo "==> Android debug build and unit tests"
(cd "${repo_root}/android" && ./gradlew --no-daemon --console=plain :app:assembleDebug :app:testDebugUnitTest)

for avd in "${avds[@]}"; do
  read_active_emulator_serials
  if [[ ${#active_serials[@]} -ne 0 ]]; then
    echo "Stop running Android emulators before this serial verifier starts: ${active_serials[*]}" >&2
    exit 1
  fi

  echo "==> Starting ${avd}"
  emulator -avd "${avd}" -no-snapshot -no-boot-anim -no-audio -no-window \
    >"${TMPDIR:-/tmp}/fastmd-${avd}-emulator.log" 2>&1 &

  for _ in {1..60}; do
    read_active_emulator_serials
    if [[ ${#active_serials[@]} -eq 1 ]]; then
      started_serial="${active_serials[0]}"
      break
    fi
    sleep 2
  done
  if [[ -z "${started_serial}" ]]; then
    echo "${avd} did not appear in adb within two minutes. See ${TMPDIR:-/tmp}/fastmd-${avd}-emulator.log." >&2
    exit 1
  fi

  until [[ "$(adb -s "${started_serial}" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" == "1" ]]; do
    sleep 3
  done

  api_level="$(adb -s "${started_serial}" shell getprop ro.build.version.sdk | tr -d '\r')"
  echo "==> ${avd} (API ${api_level}) connected tests"
  (cd "${repo_root}/android" && ./gradlew --no-daemon --console=plain :app:connectedDebugAndroidTest)

  shutdown_emulator "${started_serial}"
  started_serial=""
done

echo "Android API floor and current-SDK emulator gates passed."
