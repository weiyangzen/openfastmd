#!/usr/bin/env bash
# FM-P-04 acceptance gate: @mallard/render-bw reference renderer, upstream adapter and headless CLI kernel.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
R=mallard/packages/render-bw
pkg "$R" @mallard/render-bw
check "mermaid is no hard dependency of render-bw, at most an optional peer pinned to 11.14.0" python3 - <<'PY'
import json, sys
p = json.load(open("mallard/packages/render-bw/package.json"))
peer = (p.get("peerDependencies") or {}).get("mermaid")
optional = ((p.get("peerDependenciesMeta") or {}).get("mermaid") or {}).get("optional")
if "mermaid" in (p.get("dependencies") or {}) or (peer is not None and ("11.14.0" not in peer or not optional)):
    sys.exit("mermaid must be an optional peer dependency pinned to 11.14.0")
PY
open_guards "$R"
std_guards FM-P-04 "$R"
slice FM-P-04
gate_end FM-P-04
