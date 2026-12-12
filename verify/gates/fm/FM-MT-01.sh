#!/usr/bin/env bash
# FM-MT-01 acceptance gate: Mallard topology family trees against the annotated valid/invalid topology corpus.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
F=mallard/dialects/topology/src/trees
node_tests "$F"
topology_family "$F/index.ts" tree behaviorTree searchTree
open_guards "$F"
std_guards FM-MT-01 "$F"
slice FM-MT-01
gate_end FM-MT-01
