#!/usr/bin/env bash
# FM-MC-04 acceptance gate: charts/hierarchy family, forward aliases, unknown passthrough and the @mallard/mermaid-compat entry.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
M=mallard/dialects/mermaid-compat
F=$M/src/charts-hierarchy
node_tests "$F"
mermaid_family "$F/index.ts" pie quadrantChart xychart sankey radar treemap mindmap venn ishikawa treeView info
pkg "$M" @mallard/mermaid-compat
mermaid_family "$M/src/index.ts" $(all_ids)
check "forward aliases (W_ALIAS_NOT_UPSTREAM) + unknown diagrams byte-identical (W_UNKNOWN_DIAGRAM)" \
  node tools/fm_gates/mermaid_diff/family_roundtrip.mjs --aliases "$M/src/index.ts"
open_guards "$F" "$M/src/index.ts" "$M/package.json"
std_guards FM-MC-04 "$F" "$M/src/index.ts" "$M/package.json"
slice FM-MC-04
gate_end FM-MC-04
