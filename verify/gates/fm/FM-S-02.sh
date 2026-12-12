#!/usr/bin/env bash
# FM-S-02 acceptance gate: layout and geometry routing core over MallardDocumentIR.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=$CLOSED_LEAF/src/layout-geometry
node_tests "$L"
guard head_leak_scan --all "$L"
std_guards FM-S-02 "$L"
slice FM-S-02
gate_end FM-S-02
