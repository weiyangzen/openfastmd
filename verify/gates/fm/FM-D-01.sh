#!/usr/bin/env bash
# FM-D-01 acceptance gate: macOS host on the ui/ shell, typed bridge, open/closed packaging; kernel frozen.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
M=apps/macos
check "macOS kernel non-regression (verify/keep/check_kernel.sh)" bash verify/keep/check_kernel.sh
check "swift test (apps/macos, full suite)" in_dir "$M" swift test
check "the 6 inline-HTML renderer tests are gone from swift test list" bash -c \
  'out=$(cd apps/macos && swift test list) && ! printf "%s\n" "$out" | grep -E "markdownRenderer(EmbedsPreviewChrome|InjectsBaseHref|IncludesRichFixture|PreservesCJKFixture|DisablesRawHTML)|markdownFixtureIsSerializedIntoPreviewPayload"'
check "ui/ behaviour tests (carry the migrated renderer intents)" npm --prefix ui test
need_absent "$M/Sources/FastMD/Resources/Vendor/js/mermaid.min.js"
check "Scripts/generate_xcodeproj.rb regenerates the project" ruby Scripts/generate_xcodeproj.rb
check "Xcode project has open and closed build configurations" python3 - <<'PY'
import json, subprocess
c = json.loads(subprocess.run(["xcodebuild", "-list", "-json", "-project", "apps/macos/FastMD.xcodeproj"], capture_output=True, check=True, text=True).stdout)["project"]["configurations"]
assert any("open" in x.lower() for x in c) and any("closed" in x.lower() for x in c), c
PY
pkg packages/endpoints/desktop/macos '@fastmd/*'
host_guards "$M/Sources" packages/endpoints/desktop/macos
evidence FM-D-01
std_guards FM-D-01 packages/endpoints/desktop/macos "$M" Scripts/generate_xcodeproj.rb Scripts/run_manual_smoke.sh
slice FM-D-01
gate_end FM-D-01
