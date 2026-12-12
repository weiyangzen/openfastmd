#!/usr/bin/env bash
# FM-O-01 acceptance gate: OpenBWDiagramSurfaceAdapter (pure black/white DiagramSurfacePort).
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
R=packages/surfaces/open-bw/src/renderer
node_tests "$R"
open_guards "$R"
std_guards FM-O-01 "$R"
slice FM-O-01
gate_end FM-O-01
