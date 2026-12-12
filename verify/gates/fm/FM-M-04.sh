#!/usr/bin/env bash
# FM-M-04 acceptance gate: edition wiring roots, @mallard meta package/CLI and the first full matrix assembly.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
pkg packages/edition-wiring @fastmd/edition-wiring
pkg closed/edition "@fastmd""-closed/edition"
pkg mallard/meta @mallard/meta
mkdir -p "$GATE_WORK/svg"
check "mallard CLI: validate reports the annotated codes; svg is deterministic and script-free" python3 - "$GATE_WORK/svg" <<'PY'
import json, os, subprocess, sys
m = json.load(open("mallard/conformance/manifest.json"))
cli = lambda *a: subprocess.run(["npx", "--no-install", "mallard", *a], capture_output=True, text=True)
for t, d in m["topology"].items():
    for f in d["invalid"]:
        r = cli("validate", "mallard/conformance/" + f)
        assert r.returncode != 0 and m["topology_expect"][f] in r.stdout + r.stderr, f
    for f in d["valid"]:
        a, b = (cli("svg", "mallard/conformance/" + f) for _ in (0, 1))
        assert a.returncode == 0 and a.stdout == b.stdout and "<svg" in a.stdout and "<script" not in a.stdout, f
        open(os.path.join(sys.argv[1], f.replace("/", "_") + ".svg"), "w").write(a.stdout)
PY
check "CLI SVG output has chroma 0" "$G/artifact_chroma" "$GATE_WORK/svg"
check "Scripts/build_matrix.sh --all (all 16 ship cells)" bash Scripts/build_matrix.sh --all
cells() { python3 -c 'import json, sys; print(" ".join("build/matrix/" + c["id"] for c in json.load(open("release/matrix.json"))["cells"] if c["status"] == "ship" and c["edition"].startswith(sys.argv[1])))' "$1"; }
need_dir $(cells "")
guard artifact_chroma $(cells open)
guard closed_symbol_scan $(cells open)
guard head_leak_scan --all $(cells "")
for j in J-01 J-02 J-03 J-04 J-05 J-06 J-07 J-08 J-09 J-10 J-11 J-13 J-14 J-15 J-16; do journey "$j"; done
evidence FM-M-04
std_guards FM-M-04 packages/edition-wiring closed/edition mallard/meta mallard/README.md
gate_end FM-M-04
