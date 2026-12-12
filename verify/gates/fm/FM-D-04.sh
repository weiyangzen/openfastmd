#!/usr/bin/env bash
# FM-D-04 acceptance gate: Windows 11 Explorer select -> Space TriggerSource and NSIS installers.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
C=crates/fastmd-platform-windows
T=apps/desktop-tauri/src-tauri
check "cargo test -p fastmd-platform-windows --offline" cargo test -p fastmd-platform-windows --offline
check "tauri.conf.json + tauri.windows.conf.json build nsis bundles with the .md file association" python3 - <<'PY'
import json
b = json.load(open("apps/desktop-tauri/src-tauri/tauri.conf.json")).get("bundle", {})
b.update(json.load(open("apps/desktop-tauri/src-tauri/tauri.windows.conf.json")).get("bundle", {}))
t = b.get("targets"); fa = b.get("fileAssociations") or []
assert t == "all" or "nsis" in ([t] if isinstance(t, str) else t), t
assert any(a.get("ext") and "md" in a["ext"] for a in fa), fa
PY
pkg packages/endpoints/desktop/windows '@fastmd/*'
host_guards "$C" "$T/windows" packages/endpoints/desktop/windows
evidence FM-D-04
std_guards FM-D-04 packages/endpoints/desktop/windows "$C" "$T/tauri.windows.conf.json" "$T/windows"
slice FM-D-04
gate_end FM-D-04
