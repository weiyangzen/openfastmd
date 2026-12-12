#!/usr/bin/env bash
# FM-S-04 acceptance gate: canvas undo/redo, single-.md write-back, conflict recovery and the closed package.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=$CLOSED_LEAF
node_tests "$L/src/session"
pkg "$L" "$CLOSED_PKG"
guard head_leak_scan --all "$L"
std_guards FM-S-04 "$L/src/session" "$L/src/index.ts" "$L/package.json"
slice FM-S-04
gate_end FM-S-04
