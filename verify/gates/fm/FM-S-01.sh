#!/usr/bin/env bash
# FM-S-01 acceptance gate: polychrome stylization engine (10 orthogonal flagship presets + 21 legacy aliases, backgrounds, token resolution, slot binding).
# Contract: closed/docs/beautify/MB_MallardBeautify_Blueprint.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=$CLOSED_LEAF/src/stylization
M=$CLOSED_LEAF/verify/contracts/manifest.json
node_tests "$L"
node_eval "presetIds lists the 10 pinned orthogonal flagship presets and resolves all 21 legacy aliases" \
  "const fs = await import('node:fs'); const m = JSON.parse(fs.readFileSync('./$M', 'utf8')); const s = await import('./$L/index.ts'); const want = m.flagship_styles.map((x) => x.key); if (!Array.isArray(s.presetIds) || s.presetIds.length !== want.length || want.some((k, i) => s.presetIds[i] !== k)) throw new Error('presetIds mismatch: ' + JSON.stringify(s.presetIds)); for (const [oldKey, canonical] of Object.entries(m.legacy_preset_aliases)) { const got = s.getStylePreset(oldKey)?.key; if (got !== canonical) throw new Error('alias ' + oldKey + ' -> ' + got + ' expected ' + canonical); }"
guard head_leak_scan --all "$L"
std_guards FM-S-01 "$L"
slice FM-S-01
gate_end FM-S-01
