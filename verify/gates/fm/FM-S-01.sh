#!/usr/bin/env bash
# FM-S-01 acceptance gate: polychrome stylization engine (21 presets, backgrounds, token resolution, slot binding).
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=$CLOSED_LEAF/src/stylization
node_tests "$L"
ids="minimal $(python3 -c 'import sys; sys.path.insert(0, "tools/fm_gates/lib"); import fmscan; print(" ".join(fmscan.closed_preset_ids(".")))')"
node_eval "presetIds lists 21 distinct presets including every preset named by the blueprint" \
  "const p = (await import('./$L/index.ts')).presetIds; if (!Array.isArray(p) || new Set(p).size !== 21) throw new Error('presetIds: ' + (p && p.length)); const miss = '$ids'.split(' ').filter((i) => !p.includes(i)); if (miss.length) throw new Error('missing presets: ' + miss.join(', '));"
guard head_leak_scan --all "$L"
std_guards FM-S-01 "$L"
slice FM-S-01
gate_end FM-S-01
