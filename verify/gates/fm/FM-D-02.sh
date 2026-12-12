#!/usr/bin/env bash
# FM-D-02 acceptance gate: single ui/ shell, DiagramSurfacePort mount, hover removal, offline shell build.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
pkg packages/endpoints/desktop/ui-host '@fastmd/*'
check "ui/ behaviour tests (npm --prefix ui test)" npm --prefix ui test
check "ui/ offline shell build (npm --prefix ui run build)" npm --prefix ui run build
guard offline_csp_check ui/dist
guard artifact_chroma ui/dist
check "ui/ imports no mermaid directly (no dependency in ui/package.json)" python3 -c \
  'import json, sys; p = json.load(open("ui/package.json")); sys.exit(1 if any("mermaid" in (p.get(k) or {}) for k in ("dependencies", "devDependencies", "peerDependencies")) else 0)'
guard closed_symbol_scan ui/src ui/dist packages/endpoints/desktop/ui-host
host_guards ui packages/endpoints/desktop/ui-host
std_guards FM-D-02 packages/endpoints/desktop/ui-host ui
slice FM-D-02
gate_end FM-D-02
