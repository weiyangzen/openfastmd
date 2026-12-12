#!/usr/bin/env bash
# FM-B-04 acceptance gate: iOS FastMDMobileHistory (history, trie + BM25 search, reader chrome).
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
need_dir ios/Sources/FastMDMobileHistory ios/Tests/FastMDMobileHistoryTests ios/App/Library
check "swift test --package-path ios --filter FastMDMobileHistoryTests" swift test --package-path ios --filter FastMDMobileHistoryTests
host_guards ios/Sources/FastMDMobileHistory ios/App/Library
std_guards FM-B-04 ios/Sources/FastMDMobileHistory ios/Tests/FastMDMobileHistoryTests ios/App/Library
slice FM-B-04
gate_end FM-B-04
