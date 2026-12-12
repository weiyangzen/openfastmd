#!/usr/bin/env bash
# FM-O-02 acceptance gate: B&W structure viewer, closed-metadata fidelity, zero closed/colour dependency proof.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
O=packages/surfaces/open-bw
node_tests "$O/src/interchange"
pkg "$O" @fastmd/open-bw
no_closed_deps @fastmd/open-bw
open_guards "$O"
std_guards FM-O-02 "$O/src/interchange" "$O/src/index.ts" "$O/package.json"
slice FM-O-02
gate_end FM-O-02
