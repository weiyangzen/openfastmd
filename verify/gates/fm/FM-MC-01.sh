#!/usr/bin/env bash
# FM-MC-01 acceptance gate: Mermaid graph-family dialect family, upstream-differential conformance.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
F=mallard/dialects/mermaid-compat/src/graph-family
node_tests "$F"
mermaid_family "$F/index.ts" flowchart flowchart-v2 state stateDiagram class classDiagram er
open_guards "$F"
std_guards FM-MC-01 "$F"
slice FM-MC-01
gate_end FM-MC-01
