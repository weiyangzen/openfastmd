# Shared helpers for verify/gates/fm/<ID>.sh (sourced; bash 3.2 compatible; no network, no skips).
# Every check prints "PASS  <what>" or "FAIL  <what>"; gate_end prints the summary and sets the exit code.
# Contract reference: tools/fm_gates/item_contracts.md.
set -euo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
export NO_COLOR=1 CI=1 PYTHONDONTWRITEBYTECODE=1
G=tools/fm_gates/guards
GATE_FAILS=0
GATE_WORK=$(mktemp -d)
trap 'rm -rf "$GATE_WORK"' EXIT

pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; GATE_FAILS=$((GATE_FAILS + 1)); }
excerpt() { sed -e $'s/\x1b\\[[0-9;?]*[A-Za-z]//g' "$1" | { grep -E "${2:-FAIL|[Ee]rror|failed}" || tail -n 3 "$1"; } | head -n 4 | tr '\n' ' ' | cut -c1-400; }

# check "<label>" cmd...   run a command; PASS on exit 0, FAIL with an excerpt of its output otherwise.
check() {
  local label=$1; shift
  local log="$GATE_WORK/log.$RANDOM"
  if "$@" >"$log" 2>&1; then pass "$label"; else fail "$label: $(excerpt "$log")"; fi
}
# in_dir <dir> cmd...   run a command inside a directory (for use with check).
in_dir() { local d=$1; shift; (cd "$d" && "$@"); }

need_file() { local f; for f in "$@"; do if [[ -f "$f" ]]; then pass "deliverable $f"; else fail "deliverable $f missing"; fi; done; }
need_dir() {
  local d; for d in "$@"; do
    if [[ -d "$d" ]] && [[ -n "$(find "$d" -type f -not -name '.*' 2>/dev/null | head -n 1)" ]]; then pass "deliverable $d/"; else fail "deliverable $d/ missing or empty"; fi
  done
}
need_absent() { local f; for f in "$@"; do if [[ -e "$f" ]]; then fail "$f must be deleted"; else pass "$f deleted"; fi; done; }
need_glob() { # need_glob <min> <dir> <find -name pattern>
  local n; n=$( { find "$2" -type f -name "$3" 2>/dev/null || true; } | wc -l | tr -d ' ')
  if ((n >= $1)); then pass "$2 has $n file(s) matching $3 (need >= $1)"; else fail "$2 has $n file(s) matching $3 (need >= $1)"; fi
}

# Closed leaf root and closed package name, derived (never written literally in the open tree).
CLOSED_LEAF=$(python3 -c 'import json; print(json.load(open("Docs/refactor/blueprint_stack.json"))["boundaries"]["leaf_roots"]["closed-studio"])' 2>/dev/null || echo closed/packages/MISSING)
CLOSED_PKG="@fastmd""-closed/${CLOSED_LEAF##*/}"

# pkg <dir> <name|scope/*>   package.json (contracted name or scope, type=module, scripts.test, exports|main),
# importable by name from the repo root without a build step, and `npm test --workspace <dir>` green.
# Workspace links come from the master's npm install; gates never install.
pkg() {
  local dir=$1 want=$2 npmw=(npm test --workspace "$1") name
  case $dir in closed/*) npmw=(npm --prefix closed test --workspace "${dir#closed/}") ;; esac
  if name=$(python3 - "$dir/package.json" "$want" 2>&1 <<'PY'
import json, sys
p = json.load(open(sys.argv[1])); want = sys.argv[2]; n = p.get("name", "")
ok_name = n.startswith(want[:-1]) if want.endswith("*") else n == want
bad = [m for m, ok in (("name " + repr(n) + " != " + want, ok_name), ("type != module", p.get("type") == "module"),
       ("no scripts.test", bool((p.get("scripts") or {}).get("test"))), ("no exports/main", bool(p.get("exports") or p.get("main")))) if not ok]
print("; ".join(bad) if bad else n); sys.exit(1 if bad else 0)
PY
  ); then
    pass "package $name at $dir"
    check "$name importable without a build step" in_dir "$(dirname "$dir")" node --input-type=module -e "await import('$name')"
    check "${npmw[*]}" "${npmw[@]}"
  else fail "package $dir/package.json: $(echo "$name" | tail -n 1)"; fi
}
# node_eval "<label>" <js>   behavioural assertion in an ES module (throws -> FAIL).
node_eval() { check "$1" node --input-type=module -e "$2"; }
# node_tests <dir>   behavioural tests of an item that owns no package.json: node --test over *.test.ts.
node_tests() {
  local n; n=$( { find "$1" -type f -name '*.test.ts' 2>/dev/null || true; } | wc -l | tr -d ' ')
  if ((n == 0)); then fail "no *.test.ts behaviour tests under $1"; return; fi
  check "node --test ($n *.test.ts files under $1)" node --test "$1/**/*.test.ts"
}

# guard <name> [args...]   run a shared guard against the repo root.
guard() { local g=$1; shift; check "guard $g $*" "$G/$g" . "$@"; }
# std_guards <ID> <path>...   guards every item gate runs over its owned paths.
std_guards() {
  local id=$1; shift
  guard file_loc_cap --item "$id" "$@"
  guard no_source_text_assertion "$@"
  guard head_leak_scan "$@"
  guard dep_graph_guard "$@"
  check "budget_tally $id (changes against HEAD)" "$G/budget_tally" . HEAD "$id"
  scope_check "$id"
}
# open_guards <path>...   open-tree rules: zero chroma in source tokens/artifacts, zero closed references.
open_guards() { guard artifact_chroma --tokens "$@"; guard closed_symbol_scan "$@"; }
# host_guards <path>...   host rules: zero pointer triggers, zero edition x host specific source.
host_guards() { guard pointer_trigger_scan "$@"; guard cell_specific_source_scan "$@"; }
# no_closed_deps <workspace>   the installed dependency tree of an open package holds no closed package.
no_closed_deps() {
  local out
  if out=$(npm ls --workspace "$1" --all --parseable 2>&1) && ! printf '%s\n' "$out" | grep -qE "(^|/)closed/|$CLOSED_PKG|${CLOSED_LEAF##*/}"; then
    pass "dependency tree of $1 holds no closed package"
  else fail "dependency tree of $1: $(printf '%s\n' "$out" | grep -E "closed|ERR" | head -n 2 | tr '\n' ' ')"; fi
}
# all_ids   the 30 upstream ids of the conformance manifest.
all_ids() { python3 -c 'import json; print(" ".join(json.load(open("mallard/conformance/manifest.json"))["diagrams"]))'; }

# scope_check <ID>   when the work tree carries changes inside the item's owned_paths (i.e. it is this item's
# candidate), every changed/untracked path must be inside them (derived lock files excepted). A tree whose
# changes all lie elsewhere (e.g. FM-M-06 re-running every gate) is not this item's candidate.
scope_check() {
  if python3 - "$1" >"$GATE_WORK/scope" 2>&1 <<'PY'
import subprocess, sys
sys.path.insert(0, "tools/fm_gates/lib")
import fmscan
owned = fmscan.blueprint_items("Docs/refactor").get(sys.argv[1], {}).get("owned_paths", [])
out = subprocess.run(["git", "status", "--porcelain", "-uall", "--no-renames"], capture_output=True, text=True).stdout
bad = []
for line in out.splitlines():
    p = line[3:].strip().strip('"')
    if p in ("package-lock.json", "Cargo.lock") or p.endswith("/package-lock.json"):
        continue
    if not any(p == o.rstrip("/") or p.startswith(o if o.endswith("/") else o + "/") or p == o for o in owned):
        bad.append(p)
lines = out.splitlines()
if not owned:
    print("no owned_paths found for the item"); sys.exit(1)
if len(bad) == len([l for l in lines if l[3:].strip().strip('"') not in ("package-lock.json", "Cargo.lock")]):
    print(f"no candidate changes inside owned_paths ({len(bad)} change(s) elsewhere belong to another item)"); sys.exit(0)
print(("outside owned_paths: " + ", ".join(bad[:6])) if bad else f"{len(lines)} changed path(s) inside owned_paths")
sys.exit(1 if bad else 0)
PY
  then pass "scope: $(cat "$GATE_WORK/scope")"; else fail "scope: $(cat "$GATE_WORK/scope")"; fi
}

# slice <ID>   the item's journey slices (FM-M-09 runner is mandatory: missing runner = FAIL).
slice() {
  if [[ ! -f Tests/acceptance/run.sh ]]; then fail "Tests/acceptance/run.sh missing (journey slices for $1 cannot run)"; return; fi
  check "journey slices: run.sh --slice $1" bash Tests/acceptance/run.sh --slice "$1"
}
journey() {
  if [[ ! -f Tests/acceptance/run.sh ]]; then fail "Tests/acceptance/run.sh missing (journey $1 cannot run)"; return; fi
  check "journey $1: run.sh --journey $1" bash Tests/acceptance/run.sh --journey "$1"
}

# mermaid_family <entry.ts> <upstream-id>...   upstream differential conformance (mallard/conformance).
mermaid_family() { local e=$1; shift; check "upstream differ over $e: $*" node tools/fm_gates/mermaid_diff/family_roundtrip.mjs "$e" "$@"; }
# topology_family <entry.ts> <type>...   valid/invalid topology corpus with annotated error codes.
topology_family() { local e=$1; shift; check "topology corpus over $e: $*" node tools/fm_gates/topology_corpus.mjs "$e" "$@"; }

# no_screenshots   image/video files are only allowed as design references (Docs/zenlayout/) and app icons.
no_screenshots() {
  local bad
  bad=$(git ls-files -co --exclude-standard | grep -iE '\.(png|jpe?g|mov|mp4|gif|webp|heic)$' \
        | grep -vE '^Docs/zenlayout/|(^|/)icons/|\.xcassets/|/res/(mipmap|drawable)[^/]*/' ; \
        git ls-files -co --exclude-standard | grep -iE 'screen[ _-]?shot' || true)
  if [[ -z "$bad" ]]; then pass "no screenshots or recordings in the repository"; else fail "screenshots/recordings committed: $(echo "$bad" | head -n 3 | tr '\n' ' ')"; fi
}
# evidence <ID>   T2 structured host evidence logs, validated by the FM-M-09 validator.
evidence() {
  local dir="Tests/acceptance/evidence/$1" f n=0
  if [[ ! -f Tests/acceptance/evidence/validate.py ]]; then fail "Tests/acceptance/evidence/validate.py missing"; return; fi
  for f in $(find "$dir" -type f \( -name '*.json' -o -name '*.jsonl' -o -name '*.log' \) 2>/dev/null | sort); do
    n=$((n + 1))
    check "evidence $f validates" python3 Tests/acceptance/evidence/validate.py "$f"
    if python3 - "$f" <<'PY'
import re, sys
t = open(sys.argv[1], encoding="utf-8").read()
need = [r"host[_ -]?version", r"session", r"scenario", r"\b(pass|passed|release|released)\b"]
sys.exit(0 if all(re.search(p, t, re.I) for p in need) else 1)
PY
    then pass "evidence $f records host version, session type and per-scenario pass/release"; else fail "evidence $f lacks host version / session type / per-scenario results"; fi
  done
  if ((n == 0)); then fail "no structured evidence log under $dir/"; fi
  no_screenshots
}

# all_gates   re-run every other item gate (FM-M-06 closure); each must exit 0.
all_gates() {
  local g id
  for g in verify/gates/fm/FM-*.sh; do
    id=$(basename "$g" .sh); [[ $id == "$1" ]] && continue
    check "gate $id" bash "$g"
  done
}

gate_end() {
  if ((GATE_FAILS == 0)); then echo "$1 gate: PASS"; else echo "$1 gate: FAIL ($GATE_FAILS check(s) failed)"; exit 1; fi
}
