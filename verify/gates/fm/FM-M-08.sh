#!/usr/bin/env bash
# FM-M-08 acceptance gate: build matrix driver, version identity derivation and local CI.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
need_file Scripts/build_matrix.sh tools/fm_release/fm_release
need_dir ci/local
check "build_matrix.sh --list prints exactly the 16 ship cells of release/matrix.json" python3 - <<'PY'
import json, subprocess
want = sorted(c["id"] for c in json.load(open("release/matrix.json"))["cells"] if c["status"] == "ship")
got = sorted(subprocess.run(["bash", "Scripts/build_matrix.sh", "--list"], capture_output=True, text=True, check=True).stdout.split())
assert len(want) == 16 and got == want, (got, want)
PY
check "fm_release check (derived versions and identifiers agree with VERSION and release/identity.json)" tools/fm_release/fm_release check
# Master instrument change 2026-12-05: FM-M-08 cannot depend on host items, so the sample cell is judged in
# both directions. Real artifact builds of all 16 cells are J-14 at FM-M-04.
check "fm_release cell-json derives open-web-noarch from VERSION and identity.json" python3 - <<'PY'
import json, subprocess
cell = json.loads(subprocess.run(["tools/fm_release/fm_release", "cell-json", "--cell", "open-web-noarch", "--format", "json"], capture_output=True, text=True, check=True).stdout)
spec = next(c for c in json.load(open("release/matrix.json"))["cells"] if c["id"] == "open-web-noarch")
ident = json.load(open("release/identity.json"))
ed = ident.get("editions", ident)["open"]
assert cell["id"] == spec["id"] and cell["edition"] == "open" and cell["host"] == spec["host"], cell
assert cell["version"] == open("VERSION").read().strip(), cell
assert cell["identity"] == ed, (cell["identity"], ed)
PY
check "build_matrix.sh --dry-run --cell open-web-noarch plans the cell" bash Scripts/build_matrix.sh --dry-run --cell open-web-noarch
if [[ -d packages/endpoints/desktop/web && -f ui/web/index.html ]]; then
  check "build_matrix.sh --cell open-web-noarch builds (web host present)" bash Scripts/build_matrix.sh --cell open-web-noarch
  need_file build/matrix/open-web-noarch/cell.json
  guard artifact_chroma build/matrix/open-web-noarch
  guard closed_symbol_scan build/matrix/open-web-noarch
else
  check "without the web host the build refuses, names owner FM-D-06 and writes no artifact" bash -c '
    rm -rf build/matrix/open-web-noarch
    out=$(bash Scripts/build_matrix.sh --cell open-web-noarch 2>&1) && st=0 || st=$?
    printf "%s\n" "$out" | grep -q "owner FM-D-06" || exit 1
    printf "%s\n" "$out" | grep -q "0 built, 1 not built" || exit 1
    test ! -e build/matrix/open-web-noarch/cell.json'
fi
guard head_leak_scan Scripts ci/local tools/fm_release .envrc.example Docs/Development_Environments.md
guard cell_specific_source_scan Scripts ci/local tools/fm_release
std_guards FM-M-08 Scripts/build_matrix.sh tools/fm_release ci/local Docs/Development_Environments.md
slice FM-M-08
gate_end FM-M-08
