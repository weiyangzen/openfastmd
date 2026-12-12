#!/usr/bin/env bash
# FM-S-05 acceptance gate: polychrome layouts of the 7 Agent/HAI topologies.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=$CLOSED_LEAF/src/topology-layouts
node_tests "$L"
guard head_leak_scan --all "$L"
std_guards FM-S-05 "$L"
slice FM-S-05
gate_end FM-S-05
