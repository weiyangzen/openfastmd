#!/usr/bin/env bash
# FM-M-09 acceptance gate: J-01..J-16 acceptance suite, golden documents, ranking fixtures, evidence validator.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
A=Tests/acceptance
need_file "$A/run.sh" "$A/evidence/validate.py"
check "run.sh --list names all 16 journeys" bash -c 'out=$(bash Tests/acceptance/run.sh --list) && for j in $(seq -f "J-%02g" 1 16); do printf "%s\n" "$out" | grep -q "$j" || exit 1; done'
check "golden documents carry every upstream id, upstream-valid per the pinned differ" python3 - <<'PY'
import glob, json, re, subprocess, sys, tempfile
ids = set(json.load(open("mallard/conformance/manifest.json"))["diagrams"])
fence = re.compile(r"^```mermaid[ \t]*\n(.*?)^```", re.S | re.M)
blocks = [b for f in glob.glob("Tests/acceptance/golden/**/*.md", recursive=True) for b in fence.findall(open(f).read())]
tmp = tempfile.mkdtemp(); files = []
if not blocks:
    sys.exit("no mermaid fences under Tests/acceptance/golden/")
for n, b in enumerate(blocks):
    files.append(f"{tmp}/{n}.mmd"); open(files[-1], "w").write(b)
r = json.loads(subprocess.run(["node", "tools/fm_gates/mermaid_diff/differ.mjs", "--verdict", *files], capture_output=True, text=True).stdout or "{}")
seen = {v.get("detected") for v in r.get("verdicts", []) if v.get("accepted")}
sys.exit(0 if ids <= seen else "upstream ids missing from golden docs: " + ", ".join(sorted(ids - seen)))
PY
check "evidence validator rejects an empty log" bash -c 'test -f Tests/acceptance/evidence/validate.py && ! python3 Tests/acceptance/evidence/validate.py /dev/null'
need_glob 1 "$A" '*rank*.json'
check "every item slice resolves (run.sh --list)" bash -c 'out=$(bash Tests/acceptance/run.sh --list) && for i in FM-P-01 FM-MC-01 FM-MT-01 FM-O-02 FM-S-01 FM-D-01 FM-B-01; do printf "%s\n" "$out" | grep -q "$i" || exit 1; done'
std_guards FM-M-09 "$A"
slice FM-M-09
gate_end FM-M-09
