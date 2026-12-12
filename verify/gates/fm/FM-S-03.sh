#!/usr/bin/env bash
# FM-S-03 acceptance gate: polychrome three-state linked canvas (ClosedColorMallardAdapter).
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=$CLOSED_LEAF/src/canvas
node_tests "$L"
guard head_leak_scan --all "$L"
std_guards FM-S-03 "$L"
slice FM-S-03
gate_end FM-S-03
