#!/usr/bin/env bash
# FM-B-05 acceptance gate: Android history/library features and core search (trie + BM25).
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
S=android/core/src/main/java/com/fastmd/mobile/core/search
need_dir android/feature/history android/feature/library "$S" android/core/src/test/java/com/fastmd/mobile/core/search
check "Gradle unit tests (all modules and variants)" in_dir android ./gradlew --offline --console=plain test
host_guards android/feature "$S"
std_guards FM-B-05 android/feature/history android/feature/library "$S" android/core/src/test/java/com/fastmd/mobile/core/search
slice FM-B-05
gate_end FM-B-05
