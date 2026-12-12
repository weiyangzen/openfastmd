#!/usr/bin/env bash
# FM-MT-02 acceptance gate: Mallard topology family matrices against the annotated valid/invalid topology corpus.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
F=mallard/dialects/topology/src/matrices
node_tests "$F"
topology_family "$F/index.ts" matrix
open_guards "$F"
std_guards FM-MT-02 "$F"
slice FM-MT-02
gate_end FM-MT-02
