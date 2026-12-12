#!/usr/bin/env bash
# FM-P-07 acceptance gate: strict offline CSP shell contract and cross-host bridge protocol.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
D=packages/platform/fastmd-diagram-port/src
need_file "$D/index.ts"
node_tests "$D/shell"
node_tests "$D/bridge"
guard closed_symbol_scan "$D/shell" "$D/bridge" "$D/index.ts"
guard cell_specific_source_scan "$D/shell" "$D/bridge" "$D/index.ts"
std_guards FM-P-07 "$D/shell" "$D/bridge" "$D/index.ts"
slice FM-P-07
gate_end FM-P-07
