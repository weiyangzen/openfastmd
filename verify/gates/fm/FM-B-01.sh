#!/usr/bin/env bash
# FM-B-01 acceptance gate: iOS core slimming and offline diagram bridge.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
check "swift test --package-path ios" swift test --package-path ios
need_absent ios/Sources/FastMDMobileCore/IOSAutomatedValidationGates.swift
pkg packages/endpoints/mobile/ios '@fastmd/*'
guard closed_symbol_scan packages/endpoints/mobile/ios ios/Sources/FastMDMobileCore
host_guards ios/Sources ios/Tests packages/endpoints/mobile/ios
std_guards FM-B-01 packages/endpoints/mobile/ios ios/Sources/FastMDMobileCore ios/Tests/FastMDMobileCoreTests ios/Package.swift
slice FM-B-01
gate_end FM-B-01
