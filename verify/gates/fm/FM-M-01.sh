#!/usr/bin/env bash
# Gate for master#FM-M-01: canon, build matrix, identity, VERSION and stack/Gantt consistency.
# Run from the repository root. No network, no skip switches.
# B3EHIVE_HOME selects the b3ehive checkout (default: $HOME/Github/b3ehive).
set -euo pipefail

cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
B3EHIVE_HOME="${B3EHIVE_HOME:-$HOME/Github/b3ehive}"
STACK=Docs/refactor/blueprint_stack.json

fails=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }

# 1. b3ehive stack, boundaries and read-only Gantt projections.
if [[ ! -x "$B3EHIVE_HOME/bin/b3ehive" ]]; then
  fail "b3ehive CLI not found at \$B3EHIVE_HOME/bin/b3ehive"
else
  for mode in stack boundaries; do
    if out=$("$B3EHIVE_HOME/bin/b3ehive" validate "$mode" "$STACK" --repo-root . 2>&1); then
      if grep -q '8 blueprints, 43 items' <<<"$out"; then
        pass "b3ehive validate $mode (8 blueprints, 43 items)"
      else
        fail "b3ehive validate $mode passed but did not report 8 blueprints / 43 items: $out"
      fi
    else
      fail "b3ehive validate $mode: $out"
    fi
  done
fi
if out=$(python3 "$B3EHIVE_HOME/execution-cron-builder/scripts/render_stack_gantt.py" "$STACK" --repo-root . --check 2>&1); then
  pass "8 read-only Gantt projections match the blueprints"
else
  fail "Gantt projections stale or missing: $(tr '\n' ' ' <<<"$out")"
fi

# 2-5. Canon, journeys, matrix, identity, VERSION, leak scan (python3 stdlib only).
tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT
if python3 - >"$tmp" 2>&1 <<'PY'
import json, os, re, sys

problems = []
def bad(msg): problems.append(msg)

canon_dir = "Docs/refactor/canon"
canon = ["agent_topology_spec.md", "build_matrix.md", "coupled_canvas_linkage_spec.md",
         "edition_boundary_contract.md", "fastmd_purge_and_stage3_ledger.md", "journeys.md",
         "mallard_salvage_absorption_ledger.md", "mermaid_gap_matrix.md",
         "three_repo_sync_contract.md", "trigger_contract.md"]
for name in canon:
    p = os.path.join(canon_dir, name)
    if not os.path.isfile(p) or os.path.getsize(p) == 0:
        bad(f"canon file missing or empty: {p}")

# journeys.md must define exactly J-01..J-16, each once, as journey table rows.
try:
    text = open(os.path.join(canon_dir, "journeys.md"), encoding="utf-8").read()
    ids = re.findall(r"^\|\s*`(J-\d{2})`\s*\|", text, re.M)
    want = [f"J-{i:02d}" for i in range(1, 17)]
    if sorted(ids) != want:
        bad(f"journeys.md must define exactly J-01..J-16 once each, found {ids}")
except OSError as e:
    bad(f"journeys.md unreadable: {e}")

# mermaid_gap_matrix.md section 0 must enumerate exactly 30 upstream diagram ids.
try:
    text = open(os.path.join(canon_dir, "mermaid_gap_matrix.md"), encoding="utf-8").read()
    m = re.search(r"<!-- upstream-diagram-ids:begin -->(.*?)<!-- upstream-diagram-ids:end -->", text, re.S)
    if not m:
        bad("mermaid_gap_matrix.md lacks the upstream-diagram-ids block")
    else:
        body = re.sub(r"```\w*", " ", m.group(1)).split()
        if len(body) != 30 or len(set(body)) != 30:
            bad(f"upstream-diagram-ids block must list 30 unique ids, found {len(body)}")
except OSError as e:
    bad(f"mermaid_gap_matrix.md unreadable: {e}")

# VERSION: one SemVer line.
try:
    lines = open("VERSION", encoding="utf-8").read().splitlines()
    semver = r"(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?"
    if len(lines) != 1 or not re.fullmatch(semver, lines[0]):
        bad(f"VERSION must be exactly one SemVer line, got {lines!r}")
except OSError:
    bad("VERSION missing")

RUNNERS = {"mac-host", "win-host-x64", "ci-linux-x64"}
EDITIONS = {"open", "closed"}
HOSTS = {"macos", "windows", "ubuntu", "ios", "android", "web"}
EXPECTED_ARCH = {"macos": {"universal"}, "windows": {"x64", "arm64"}, "ubuntu": {"amd64", "arm64"},
                 "ios": {"arm64"}, "android": {"multi-abi"}, "web": {"noarch"}}
TRIGGER = {"macos": {"select-space"}, "windows": {"select-space"}, "ubuntu": {"select-space", "open-with"},
           "ios": {"picker"}, "android": {"picker"}, "web": {"picker"}}

def load(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError) as e:
        bad(f"{path}: {e}")
        return None

matrix = load("release/matrix.json")
if isinstance(matrix, dict):
    cells = matrix.get("cells")
    if not isinstance(cells, list):
        bad("release/matrix.json: 'cells' must be a list")
        cells = []
    ids = [c.get("id") for c in cells if isinstance(c, dict)]
    if len(ids) != len(set(ids)) or None in ids:
        bad("release/matrix.json: cell ids must be present and unique")
    ship = [c for c in cells if isinstance(c, dict) and c.get("status") == "ship"]
    if len(ship) != 16:
        bad(f"release/matrix.json: expected 16 ship cells, found {len(ship)}")
    for c in cells:
        if not isinstance(c, dict):
            bad("release/matrix.json: non-object cell"); continue
        cid = c.get("id")
        if c.get("status") not in {"ship", "dev"}:
            bad(f"{cid}: status must be ship or dev")
        for key in ("id", "edition", "host", "arch", "artifacts", "build_runner", "verify_runner", "tier", "trigger", "status"):
            if key not in c:
                bad(f"{cid}: missing field {key}")
        for key, val in c.items():
            if key.endswith("_runner") and val not in RUNNERS:
                bad(f"{cid}: {key}={val!r} is not an allowed logical runner")
        if c.get("tier") not in {"T0", "T1", "T2"}:
            bad(f"{cid}: tier must be T0/T1/T2")
    pairs = {}
    for c in ship:
        e, h, a = c.get("edition"), c.get("host"), c.get("arch")
        if e not in EDITIONS or h not in HOSTS:
            bad(f"{c.get('id')}: bad edition/host {e}/{h}"); continue
        pairs.setdefault((e, h), set()).add(a)
        if not c.get("artifacts"):
            bad(f"{c.get('id')}: ship cell needs at least one artifact kind")
        if c.get("trigger") not in TRIGGER[h]:
            bad(f"{c.get('id')}: trigger {c.get('trigger')!r} not allowed for {h}")
        if h == "windows" and a == "x64" and (c.get("verify_mode") != "native" or c.get("verify_runner") != "win-host-x64"):
            bad(f"{c.get('id')}: Windows x64 must declare native verification on physical runner win-host-x64")
        if h == "ubuntu" and a == "amd64" and (c.get("verify_mode") != "native" or c.get("verify_runner") != "ci-linux-x64"):
            bad(f"{c.get('id')}: Ubuntu amd64 must declare native verification on physical runner ci-linux-x64")
    for e in EDITIONS:
        for h in HOSTS:
            if (e, h) not in pairs:
                bad(f"release/matrix.json: missing ship cell for ({e}, {h})")
            elif pairs[(e, h)] != EXPECTED_ARCH[h]:
                bad(f"release/matrix.json: ({e}, {h}) archs {sorted(pairs[(e, h)])} != {sorted(EXPECTED_ARCH[h])}")
    dev = [c for c in cells if isinstance(c, dict) and c.get("status") == "dev"]
    if not any(c.get("host") == "macos" and c.get("shell") == "tauri" for c in dev):
        bad("release/matrix.json: missing dev-only Tauri x macOS cell")

identity = load("release/identity.json")
FIELDS = ["displayName", "idPrefix", "macosBundleId", "iosBundleId", "androidApplicationId",
          "tauriIdentifier", "debPackage", "installerBasename", "logDirName", "appDataDirName"]
WANT = {"closed": {"displayName": "FastMD", "idPrefix": "ai.zenkit.fastmd", "debPackage": "fastmd"},
        "open": {"displayName": "OpenFastMD", "idPrefix": "io.github.weiyangzen.openfastmd", "debPackage": "openfastmd"}}
if isinstance(identity, dict):
    if not isinstance(identity.get("schema_version"), int):
        bad("release/identity.json: integer schema_version required")
    eds = identity.get("editions") or {}
    if set(eds) != EDITIONS:
        bad(f"release/identity.json: editions must be exactly open/closed, got {sorted(eds)}")
    for e in EDITIONS & set(eds):
        rec = eds[e]
        for f in FIELDS:
            v = rec.get(f)
            if not isinstance(v, str) or not v.strip():
                bad(f"identity {e}.{f} missing or empty")
        for f, v in WANT[e].items():
            if rec.get(f) != v:
                bad(f"identity {e}.{f} must be {v!r}, got {rec.get(f)!r}")
        prefix = rec.get("idPrefix") or ""
        for f in ("macosBundleId", "iosBundleId", "androidApplicationId", "tauriIdentifier"):
            v = rec.get(f) or ""
            if not (v == prefix or v.startswith(prefix + ".")):
                bad(f"identity {e}.{f}={v!r} is not derived from idPrefix {prefix!r}")
            if not re.fullmatch(r"[a-z][a-z0-9]*(\.[a-z][a-z0-9]*)+", v):
                bad(f"identity {e}.{f}={v!r} must be lowercase reverse-DNS")
    if EDITIONS <= set(eds):
        a, b = eds["closed"], eds["open"]
        pa, pb = a.get("idPrefix", ""), b.get("idPrefix", "")
        if pa == pb or pa.startswith(pb + ".") or pb.startswith(pa + "."):
            bad("identity: idPrefix values must be distinct and not nested")
        shared = {str(a.get(f)).lower() for f in FIELDS} & {str(b.get(f)).lower() for f in FIELDS}
        if shared:
            bad(f"identity: editions share identifiers {sorted(shared)}")

# Nothing under release/ (exported to the open repo) and no file this item writes may carry
# an IPv4 literal or a personal home path.
ipv4 = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")
home = re.compile("/" + "Users" + r"/[A-Za-z0-9._-]+|/" + "home" + r"/[A-Za-z0-9._-]+")
scan = ["VERSION"] + [os.path.join(d, f) for d, _, fs in os.walk("release") for f in fs] + \
       [f"verify/gates/fm/FM-M-0{i}.sh" for i in (1, 2, 3)]
for p in scan:
    try:
        t = open(p, encoding="utf-8", errors="replace").read()
    except OSError as e:
        bad(f"{p}: {e}"); continue
    if ipv4.search(t):
        bad(f"{p}: contains an IPv4 literal")
    if home.search(t):
        bad(f"{p}: contains a personal home path")
for i in (1, 2, 3):
    p = f"verify/gates/fm/FM-M-0{i}.sh"
    if os.path.isfile(p) and not os.access(p, os.X_OK):
        bad(f"{p}: not executable")

for msg in problems:
    print(msg)
sys.exit(1 if problems else 0)
PY
then
  pass "canon (10 files, J-01..J-16, 30 upstream ids), VERSION, release/matrix.json, release/identity.json, leak scan"
else
  while IFS= read -r line; do fail "$line"; done <"$tmp"
fi

for g in verify/gates/fm/FM-M-01.sh verify/gates/fm/FM-M-02.sh verify/gates/fm/FM-M-03.sh; do
  if bash -n "$g" 2>/dev/null; then pass "bash -n $g"; else fail "bash -n $g"; fi
done

if ((fails == 0)); then
  echo "FM-M-01 gate: PASS"
else
  echo "FM-M-01 gate: FAIL ($fails check(s) failed)"
  exit 1
fi
