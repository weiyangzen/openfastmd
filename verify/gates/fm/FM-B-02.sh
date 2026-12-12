#!/usr/bin/env bash
# FM-B-02 acceptance gate: Android core alignment, open/closed flavors, .apk/.aab packaging.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
check "Gradle unit tests of both flavors (testOpenDebugUnitTest testClosedDebugUnitTest)" \
  in_dir android ./gradlew --offline --console=plain testOpenDebugUnitTest testClosedDebugUnitTest
pkg packages/endpoints/mobile/android '@fastmd/*'
guard closed_symbol_scan packages/endpoints/mobile/android android/core android/app/src/main
host_guards android packages/endpoints/mobile/android
std_guards FM-B-02 packages/endpoints/mobile/android android
slice FM-B-02
gate_end FM-B-02
