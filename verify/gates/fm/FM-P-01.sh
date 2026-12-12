#!/usr/bin/env bash
# FM-P-01 acceptance gate: @mallard/spec schemas, lexer, diagnostics, dialect interface and public spec docs.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
S=mallard/packages/spec
need_dir mallard/docs
pkg "$S" @mallard/spec
check "schemas mallard-{ir,envelope,canvas-contract,style-slots}.v1 are JSON Schemas with \$id" python3 - <<'PY'
import glob, json, sys
for n in ("ir", "envelope", "canvas-contract", "style-slots"):
    fs = glob.glob(f"mallard/packages/spec/**/mallard-{n}.v1*.json", recursive=True)
    if not fs:
        sys.exit(f"no mallard-{n}.v1*.json schema")
    d = json.load(open(fs[0]))
    if "$schema" not in d or "$id" not in d:
        sys.exit(f"{fs[0]}: no $schema / $id")
PY
open_guards "$S" mallard/docs
std_guards FM-P-01 "$S" mallard/docs
slice FM-P-01
gate_end FM-P-01
