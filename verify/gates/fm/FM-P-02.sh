#!/usr/bin/env bash
# FM-P-02 acceptance gate: @mallard/core IR, graph<->matrix bijections, reorderings and invariant validators.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
C=mallard/packages/core
pkg "$C" @mallard/core
node_eval "bijection API exported (toAdjacencyMatrix, fromMatrixToGraph, toIncidenceMatrix)" \
  "const m = await import('@mallard/core'); for (const f of ['toAdjacencyMatrix', 'fromMatrixToGraph', 'toIncidenceMatrix']) if (typeof m[f] !== 'function') throw new Error('missing export ' + f);"
open_guards "$C"
std_guards FM-P-02 "$C"
slice FM-P-02
gate_end FM-P-02
