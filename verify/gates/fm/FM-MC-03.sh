#!/usr/bin/env bash
# FM-MC-03 acceptance gate: Mermaid architecture-systems dialect family, upstream-differential conformance.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
F=mallard/dialects/mermaid-compat/src/architecture-systems
node_tests "$F"
mermaid_family "$F/index.ts" architecture c4 block packet requirement wardley-beta
open_guards "$F"
std_guards FM-MC-03 "$F"
slice FM-MC-03
gate_end FM-MC-03
