#!/usr/bin/env bash
# FM-P-03 acceptance gate: @mallard/canvas-contract and @mallard/envelope.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
pkg mallard/packages/canvas-contract @mallard/canvas-contract
pkg mallard/packages/envelope @mallard/envelope
open_guards mallard/packages/canvas-contract mallard/packages/envelope
std_guards FM-P-03 mallard/packages/canvas-contract mallard/packages/envelope
slice FM-P-03
gate_end FM-P-03
