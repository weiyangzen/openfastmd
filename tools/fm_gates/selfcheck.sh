#!/usr/bin/env bash
# Self-check of the FM shared guards and tools (FM-M-02). Every guard must FAIL (exit 1) on its planted
# violation fixture and PASS (exit 0) on its clean fixture; extra rows prove the runtime modes (legacy
# allowlist and --item, preset ids read from the private blueprint, vendored-code exclusion, budget_tally
# and commit_domain_guard in git mode, the upstream differ). Exit non-zero if any row misbehaves.
set -euo pipefail
cd "$(dirname "$0")/../.."
export PYTHONDONTWRITEBYTECODE=1
F=tools/fm_gates/fixtures
G=tools/fm_gates/guards
W=$(mktemp -d)
trap 'rm -rf "$W"' EXIT
bad=0
printf '%-22s %-34s %-6s %-6s %s\n' GUARD CASE WANT GOT RESULT
# row <guard-label> <case> <want PASS|FAIL> cmd...   (FAIL means exit 1 exactly; any other code misbehaves)
row() {
  local label=$1 case=$2 want=$3 rc=0 got; shift 3
  "$@" >"$W/out" 2>&1 || rc=$?
  case $rc in 0) got=PASS ;; 1) got=FAIL ;; *) got="EXIT$rc" ;; esac
  if [[ $got == "$want" ]]; then printf '%-22s %-34s %-6s %-6s ok\n' "$label" "$case" "$want" "$got"
  else bad=$((bad + 1)); printf '%-22s %-34s %-6s %-6s MISBEHAVES: %s\n' "$label" "$case" "$want" "$got" "$(tail -n 2 "$W/out" | tr '\n' ' ')"; fi
}
GUARDS="file_loc_cap budget_tally artifact_chroma head_leak_scan closed_symbol_scan pointer_trigger_scan
dep_graph_guard cell_specific_source_scan commit_domain_guard no_source_text_assertion offline_csp_check"
for g in $GUARDS; do
  row "$g" "fixtures/$g/violation" FAIL "$G/$g" "$F/$g/violation"
  row "$g" "fixtures/$g/clean" PASS "$G/$g" "$F/$g/clean"
done

# file_loc_cap: a legacy allowlist entry exempts the file, except for its owner item (--item).
mkdir -p "$W/loc/src" "$W/loc/tools/fm_gates"
seq 1 900 | sed 's/^/export const v/; s/$/ = 1;/' >"$W/loc/src/legacy.ts"
echo "src/legacy.ts FM-X-01" >"$W/loc/tools/fm_gates/loc_legacy_allowlist.txt"
row file_loc_cap "allowlisted legacy file" PASS "$G/file_loc_cap" "$W/loc"
row file_loc_cap "--item owner of the legacy file" FAIL "$G/file_loc_cap" "$W/loc" --item FM-X-01
row file_loc_cap "--item another item" PASS "$G/file_loc_cap" "$W/loc" --item FM-Y-02

# closed_symbol_scan: preset ids come from the private blueprint at run time; scope name assembled from parts.
preset=$(python3 -c 'import sys; sys.path.insert(0, "tools/fm_gates/lib"); import fmscan; print(fmscan.closed_preset_ids(".")[0])')
mkdir -p "$W/cs1" "$W/cs2"
echo "export const style = '$preset';" >"$W/cs1/a.ts"
echo "import x from '@fastmd""-closed/anything';" >"$W/cs2/a.ts"
row closed_symbol_scan "preset id read from blueprint" FAIL "$G/closed_symbol_scan" "$W/cs1"
row closed_symbol_scan "closed workspace scope import" FAIL "$G/closed_symbol_scan" "$W/cs2"

# pointer_trigger_scan: vendored/minified code is out of scope, product code is not.
mkdir -p "$W/pt1/Vendor" "$W/pt2/src"
echo 'function onHover(e){return e}' >"$W/pt1/Vendor/lib.min.js"
echo 'export function onHover(e: Event) { return e; }' >"$W/pt2/src/a.ts"
row pointer_trigger_scan "vendored minified file" PASS "$G/pointer_trigger_scan" "$W/pt1"
row pointer_trigger_scan "product source" FAIL "$G/pointer_trigger_scan" "$W/pt2"

# budget_tally and commit_domain_guard in git mode on throw-away repositories.
gitc() { git -C "$1" -c user.name=fm-selfcheck -c user.email=selfcheck@example.invalid -c commit.gpgsign=false "${@:2}"; }
R=$W/repo
mkdir -p "$R/Docs/refactor" "$R/src" "$R/ui" "$R/mallard"
cp "$F/budget_tally/violation/Docs/refactor/FM_Fixture_Blueprint.md" "$R/Docs/refactor/"
echo base >"$R/ui/a.txt"
gitc "$R" init -q 2>/dev/null && gitc "$R" add -A && gitc "$R" commit -qm base && gitc "$R" tag archive/pre-mallard-refactor-v0
seq 1 5 >"$R/src/small.txt"
row budget_tally "git mode, 5 lines < loc<10" PASS "$G/budget_tally" "$R" HEAD FM-T-01
seq 1 12 >"$R/src/big.txt"
row budget_tally "git mode, 17 lines >= loc<10" FAIL "$G/budget_tally" "$R" HEAD FM-T-01
rm -f "$R/src/"*.txt
echo x >"$R/ui/b.txt" && gitc "$R" add -A && gitc "$R" commit -qm "Open-only change"
row commit_domain_guard "git mode, one domain per commit" PASS "$G/commit_domain_guard" "$R"
echo y >"$R/ui/c.txt" && echo z >"$R/mallard/d.txt" && gitc "$R" add -A && gitc "$R" commit -qm "Mixed change"
row commit_domain_guard "git mode, mallard + open commit" FAIL "$G/commit_domain_guard" "$R"

# upstream differ: identity is equal, a dropped edge is detected.
D=mallard/conformance/mermaid/flowchart-v2/accept/003.mmd
grep -v 'bug --> slash' "$D" >"$W/dropped.mmd"
row differ "identity round trip" PASS node tools/fm_gates/mermaid_diff/differ.mjs "$D" "$D"
row differ "dropped edge bug --> slash" FAIL node tools/fm_gates/mermaid_diff/differ.mjs "$D" "$W/dropped.mmd"

if ((bad == 0)); then echo "selfcheck: PASS (every guard and tool behaves)"; else echo "selfcheck: FAIL ($bad row(s) misbehave)"; exit 1; fi
