#!/usr/bin/env bash
# FM-B-03 acceptance gate: iOS App target, generated project and open/closed simulator builds.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
need_dir ios/App
check "Scripts/generate_ios_xcodeproj.rb generates ios/FastMDMobile.xcodeproj" ruby Scripts/generate_ios_xcodeproj.rb
check "open and closed configurations build for the iOS simulator (unsigned)" python3 - "$GATE_WORK" <<'PY'
import json, subprocess, sys
p = "ios/FastMDMobile.xcodeproj"
info = json.loads(subprocess.run(["xcodebuild", "-list", "-json", "-project", p], capture_output=True, check=True, text=True).stdout)["project"]
cfgs = [c for c in info["configurations"] if "open" in c.lower() or "closed" in c.lower()]
assert {"open", "closed"} <= {("open" if "open" in c.lower() else "closed") for c in cfgs}, info["configurations"]
for c in cfgs:
    subprocess.run(["xcodebuild", "-project", p, "-scheme", info["schemes"][0], "-configuration", c, "-sdk", "iphonesimulator",
                    "-derivedDataPath", sys.argv[1] + "/dd", "CODE_SIGNING_ALLOWED=NO", "build"], check=True, capture_output=True)
PY
host_guards ios/App
std_guards FM-B-03 ios/App ios/FastMDMobile.xcodeproj Scripts/generate_ios_xcodeproj.rb
slice FM-B-03
gate_end FM-B-03
