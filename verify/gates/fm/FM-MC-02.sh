#!/usr/bin/env bash
# FM-MC-02 acceptance gate: Mermaid interaction-timeline dialect family, upstream-differential conformance.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
F=mallard/dialects/mermaid-compat/src/interaction-timeline
node_tests "$F"
mermaid_family "$F/index.ts" sequence gantt timeline journey gitGraph kanban
open_guards "$F"
std_guards FM-MC-02 "$F"
slice FM-MC-02
gate_end FM-MC-02
