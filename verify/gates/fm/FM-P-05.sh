#!/usr/bin/env bash
# FM-P-05 acceptance gate: DiagramSurfacePort contract and cross-language wire-format schemas with fixtures.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
D=packages/platform/fastmd-diagram-port
need_dir "$D/src/port"
pkg "$D" @fastmd/diagram-port
check "wire-format schemas parse and ship valid + invalid fixtures" python3 - <<'PY'
import glob, json, sys
base = "packages/platform/fastmd-diagram-port/schema"
schemas = glob.glob(base + "/**/*.schema.json", recursive=True)
pos = glob.glob(base + "/**/valid/*.json", recursive=True)
neg = glob.glob(base + "/**/invalid/*.json", recursive=True)
for f in schemas + pos + neg:
    json.load(open(f))
if len(schemas) < 5 or not pos or not neg:
    sys.exit(f"{len(schemas)} schemas, {len(pos)} valid, {len(neg)} invalid fixtures (need >= 5 schemas and both kinds)")
PY
guard closed_symbol_scan "$D"
std_guards FM-P-05 "$D/src/port" "$D/schema" "$D/package.json"
slice FM-P-05
gate_end FM-P-05
