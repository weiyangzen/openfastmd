#!/usr/bin/env bash
# FM-MT-04 acceptance gate: Petri/wiring family and the @mallard/topology entry over all 8 topology types.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
T=mallard/dialects/topology
F=$T/src/petri-wiring
node_tests "$F"
topology_family "$F/index.ts" petriNet wiringDiagram
pkg "$T" @mallard/topology
topology_family "$T/src/index.ts" tree behaviorTree searchTree matrix dag hypergraph petriNet wiringDiagram
open_guards "$F" "$T/src/index.ts" "$T/package.json"
std_guards FM-MT-04 "$F" "$T/src/index.ts" "$T/package.json"
slice FM-MT-04
gate_end FM-MT-04
