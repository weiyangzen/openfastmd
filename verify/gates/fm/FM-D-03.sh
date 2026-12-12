#!/usr/bin/env bash
# FM-D-03 acceptance gate: Rust workspace without hover/theater, split Tauri thin shell, host bridge IPC.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
check "cargo test --workspace --offline (full workspace, default parallelism)" cargo test --workspace --offline
need_absent crates/fastmd-platform-macos crates/fastmd-platform-windows/src/{hover,evidence,validation,parity}.rs \
  crates/fastmd-platform-windows/examples/windows_validation_report.rs \
  crates/fastmd-platform-linux-nautilus/src/{hover,validation,live_probes,probes,diagnostics}.rs
check "ui/ shell build for the Tauri bundle" npm --prefix ui run build
guard offline_csp_check apps/desktop-tauri/src-tauri/tauri.conf.json ui/dist
check "tauri.conf.json bundles (bundle.active = true)" python3 -c \
  'import json, sys; sys.exit(0 if json.load(open("apps/desktop-tauri/src-tauri/tauri.conf.json")).get("bundle", {}).get("active") is True else 1)'
pkg packages/endpoints/desktop/tauri-host '@fastmd/*'
host_guards crates apps/desktop-tauri packages/endpoints/desktop/tauri-host
std_guards FM-D-03 packages/endpoints/desktop/tauri-host crates Cargo.toml apps/desktop-tauri
slice FM-D-03
gate_end FM-D-03
