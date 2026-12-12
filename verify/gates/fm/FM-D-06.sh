#!/usr/bin/env bash
# FM-D-06 acceptance gate: login-free local static web host with strict offline CSP.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
pkg packages/endpoints/desktop/web '@fastmd/*'
need_dir ui/web
check "web host static build (npm --prefix ui run build:web -> ui/dist-web)" npm --prefix ui run build:web
guard offline_csp_check ui/dist-web
guard closed_symbol_scan ui/web ui/dist-web packages/endpoints/desktop/web
host_guards ui/web packages/endpoints/desktop/web
std_guards FM-D-06 packages/endpoints/desktop/web ui/web ui/vite.config.ts
slice FM-D-06
gate_end FM-D-06
