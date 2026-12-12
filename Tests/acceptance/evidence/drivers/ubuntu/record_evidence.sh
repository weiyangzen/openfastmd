#!/usr/bin/env bash
# Record Ubuntu evidence from inside the GNOME session under test (run once under Wayland and once under X11).
# The session type comes from $XDG_SESSION_TYPE; the D-Bus previewer findings go into the observations.
#   bash record_evidence.sh --item FM-D-05 --suite trigger --app-name OpenFastMD \
#     --app-id io.github.weiyangzen.openfastmd.desktop --app-version 0.1.0 --edition open --out wayland.json
set -euo pipefail
here=$(cd "$(dirname "$0")/.." && pwd)
session=${XDG_SESSION_TYPE:-}
case $session in wayland|x11) ;; *) echo "XDG_SESSION_TYPE must be wayland or x11 (got '${session}')" >&2; exit 2 ;; esac
. /etc/os-release
exec python3 "$here/evidence_log.py" --host-os ubuntu --host-version "Ubuntu ${VERSION:-$VERSION_ID}" \
  --host-arch "$(dpkg --print-architecture 2>/dev/null || uname -m)" --session "$session" "$@"
