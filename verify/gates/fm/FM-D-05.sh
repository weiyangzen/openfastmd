#!/usr/bin/env bash
# FM-D-05 acceptance gate: Ubuntu 24.04 GNOME Files previewer takeover (or open-with downgrade) and .deb packages.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
C=crates/fastmd-platform-linux-nautilus
T=apps/desktop-tauri/src-tauri
check "cargo test -p fastmd-platform-linux-nautilus --offline" cargo test -p fastmd-platform-linux-nautilus --offline
check "tauri.conf.json + tauri.linux.conf.json build deb bundles with the .md file association" python3 - <<'PY'
import json
b = json.load(open("apps/desktop-tauri/src-tauri/tauri.conf.json")).get("bundle", {})
b.update(json.load(open("apps/desktop-tauri/src-tauri/tauri.linux.conf.json")).get("bundle", {}))
t = b.get("targets"); fa = b.get("fileAssociations") or []
assert t == "all" or "deb" in ([t] if isinstance(t, str) else t), t
assert any("md" in (a.get("ext") or []) or a.get("mimeType") == "text/markdown" for a in fa), fa
PY
pkg packages/endpoints/desktop/linux '@fastmd/*'
host_guards "$C" "$T/linux" packages/endpoints/desktop/linux
evidence FM-D-05
check "evidence covers both Wayland and X11 sessions" python3 -c \
  'import glob, sys; t = " ".join(open(f, errors="replace").read().lower() for f in glob.glob("Tests/acceptance/evidence/FM-D-05/**/*", recursive=True) if f.endswith((".json", ".jsonl", ".log"))); sys.exit(0 if "wayland" in t and "x11" in t else 1)'
std_guards FM-D-05 packages/endpoints/desktop/linux "$C" "$T/tauri.linux.conf.json" "$T/linux"
slice FM-D-05
gate_end FM-D-05
