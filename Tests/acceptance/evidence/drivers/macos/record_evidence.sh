#!/usr/bin/env bash
# Record macOS evidence (session aqua). Host version and arch are read from the machine; the operator answers
# every scenario. Example (J-13 Finder trigger on the open edition):
#   bash record_evidence.sh --item FM-D-01 --suite trigger --app-name OpenFastMD \
#     --app-id io.github.weiyangzen.openfastmd.mac --app-version "$(cat VERSION)" --edition open --out log.json
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
exec python3 "$here/evidence_log.py" --host-os macos --host-version "macOS $(sw_vers -productVersion)" \
  --host-arch "$(uname -m)" --session aqua "$@"
