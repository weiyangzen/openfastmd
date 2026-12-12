#!/usr/bin/env bash
# FM-M-07 acceptance gate: evidence/screenshot/hover-era documentation purge (ledger section 2.1).
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
check "ledger 2.1 purge list has zero tracked files" bash -c '! git ls-files -- ios/docs/reports ios/docs/screenshots \
  android/docs/reports android/docs/screenshots Docs/Test_Logs Docs/Notes Docs/Screenshots "Docs/todos_2026040[3-9].md" \
  Docs/Layer_1_Blueprint.md Docs/Stage1_Mobile_Blueprint.md Docs/Stage2_Blueprint.md Docs/Stage3_Blueprint.md | grep -q .'
need_file Docs/Release_Checklist.md CONTRIBUTING.md
check "release checklist and CONTRIBUTING carry no hover acceptance step" bash -c '! grep -niE "hover|悬停" Docs/Release_Checklist.md CONTRIBUTING.md'
guard head_leak_scan
no_screenshots
std_guards FM-M-07 ios/docs android/docs Docs/Release_Checklist.md CONTRIBUTING.md Tests/Fixtures ios/Tests/Fixtures android/test-fixtures
slice FM-M-07
gate_end FM-M-07
