#!/usr/bin/env bash
# FM-D-07 acceptance gate: local history and search plus reader chrome in the shared ui/ shell.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
pkg packages/endpoints/desktop/history '@fastmd/*'
need_dir ui/src/history ui/src/reader-chrome
check "ui/ behaviour tests (npm --prefix ui test)" npm --prefix ui test
guard closed_symbol_scan ui/src packages/endpoints/desktop/history
host_guards ui/src packages/endpoints/desktop/history
std_guards FM-D-07 packages/endpoints/desktop/history ui/src
slice FM-D-07
gate_end FM-D-07
