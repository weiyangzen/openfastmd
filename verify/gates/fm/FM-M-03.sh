#!/usr/bin/env bash
# Gate for master#FM-M-03 (written by FM-M-01; the FM-M-03 implementer must not edit it).
# Run from the repository root. No network (cargo runs --offline, npm never installs), no skip switches.
#
#   verify/gates/fm/FM-M-03.sh          pre-commit mode: green baseline + skeleton manifests
#   verify/gates/fm/FM-M-03.sh --post   additionally: archive tags, clean tree, salvage hashes
#                                       against the legacy repo (LEGACY_MALLARD_REPO,
#                                       default $HOME/Github/mallard, tag archive/pre-open-refactor-v0)
set -euo pipefail

cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

POST=0
case "${1:-}" in
  "") ;;
  --post) POST=1 ;;
  *) echo "usage: $0 [--post]" >&2; exit 2 ;;
esac

fails=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
strip_ansi() { sed -e $'s/\x1b\\[[0-9;?]*[A-Za-z]//g'; }
# excerpt LOG REGEX: first matching lines of a log, or its tail when nothing matches.
excerpt() { { strip_ansi <"$1" | grep -E "$2" || strip_ansi <"$1" | tail -n 3; } | head -n 5 | tr '\n' ' '; }

# --post, part 1 (before any build so build output cannot mask a dirty tree).
if ((POST)); then
  if [[ -z "$(git status --porcelain --untracked-files=normal)" ]]; then
    pass "working tree is clean"
  else
    fail "working tree is not clean: $(git status --porcelain | head -n 5 | tr '\n' ' ')"
  fi
  base=archive/pre-mallard-refactor-v0
  if git rev-parse --verify --quiet "refs/tags/$base^{commit}" >/dev/null; then
    if git merge-base --is-ancestor "refs/tags/$base" HEAD; then
      pass "tag $base resolves and is contained in HEAD"
    else
      fail "tag $base is not an ancestor of HEAD"
    fi
  else
    fail "tag $base does not resolve"
  fi
  for pair in stage3-macos:origin/stage3/macos stage3-windows:origin/stage3/windows \
              stage3-linux:origin/stage3/linux stage3-web:origin/stage3/web \
              stage3-ios:origin/stage3/ios stage3-android:origin/stage3/android \
              dev-waveterm:origin/dev; do
    tag="archive/${pair%%:*}"
    branch="${pair#*:}"
    if ! sha=$(git rev-parse --verify --quiet "refs/tags/$tag^{commit}"); then
      fail "tag $tag does not resolve"
    elif bsha=$(git rev-parse --verify --quiet "refs/remotes/$branch^{commit}") && [[ "$bsha" != "$sha" ]]; then
      fail "tag $tag ($sha) does not point at $branch ($bsha)"
    else
      pass "tag $tag resolves"
    fi
  done
fi

# 1. Rust workspace.
CARGO=$(command -v cargo || true)
[[ -z "$CARGO" && -x "$HOME/.cargo/bin/cargo" ]] && CARGO="$HOME/.cargo/bin/cargo"
if [[ -z "$CARGO" ]]; then
  fail "cargo not found (PATH or \$HOME/.cargo/bin); the Rust baseline cannot be proven green"
elif "$CARGO" test --workspace --exclude fastmd-desktop-tauri --offline -- --test-threads=1 >"$work/cargo.log" 2>&1; then
  pass "cargo test --workspace --exclude fastmd-desktop-tauri green ($(grep -c '^test result: ok' "$work/cargo.log") test binaries ok)"
else
  fail "cargo test --workspace --exclude fastmd-desktop-tauri failed: $(excerpt "$work/cargo.log" '^test result: FAILED|^error')"
fi
# Baseline debt (master instrument change 2026-12-05): the Tauri crate never compiled before the
# crates were fetched; its red tests live in the 5,304-line main.rs that FM-D-03 rewrites. Here it must compile.
if [[ -n "$CARGO" ]]; then
  if "$CARGO" build -p fastmd-desktop-tauri --tests --offline >"$work/tauri.log" 2>&1; then
    pass "fastmd-desktop-tauri compiles with tests (red tests are baseline debt owned by FM-D-03)"
  else
    fail "fastmd-desktop-tauri does not compile: $(excerpt "$work/tauri.log" '^error')"
  fi
fi

# 2. Swift package (17 tests at baseline).
if (cd apps/macos && swift test) >"$work/swift.log" 2>&1; then
  n=$(strip_ansi <"$work/swift.log" | python3 -c '
import re, sys
t = sys.stdin.read()
st = [int(x) for x in re.findall(r"Test run with (\d+) tests?\b", t)]
xc = [int(x) for x in re.findall(r"Executed (\d+) tests?, with", t)]
print((st[-1] if st else 0) + (xc[-1] if xc else 0))')
  if ((n >= 17)); then
    pass "swift test green ($n tests executed)"
  else
    fail "swift test green but only $n tests executed (need >= 17)"
  fi
else
  fail "swift test failed: $(excerpt "$work/swift.log" 'failed|error:')"
fi

# 3. ui/ Vitest (44 tests at baseline). Never installs packages.
if [[ ! -d ui/node_modules ]]; then
  fail "ui/node_modules missing (this gate never installs packages)"
elif NO_COLOR=1 CI=1 npm --prefix ui test >"$work/vitest.log" 2>&1; then
  n=$(strip_ansi <"$work/vitest.log" | sed -nE 's/^ *Tests +([0-9]+) passed.*/\1/p' | tail -n 1)
  if [[ -n "$n" ]] && ((n >= 44)); then
    pass "npm --prefix ui test green ($n tests passed)"
  else
    fail "npm --prefix ui test green but reported ${n:-no} passed tests (need >= 44)"
  fi
else
  fail "npm --prefix ui test failed: $(excerpt "$work/vitest.log" 'FAIL|failed|ERR!')"
fi

# 4. Frozen-seam check (minimal static check on the identity seam that is frozen right after this
#    item; not a product-behaviour assertion): RuntimeLogger.swift must no longer hard-code the
#    closed log directory, AppDelegate.swift must no longer hard-code the closed product name as a
#    bare string literal (status item tooltip / accessibility label).
seam_check() {
  local f=$1 needle=$2 what=$3
  if [[ ! -f "$f" ]]; then
    fail "frozen-seam: $f missing"
  elif grep -qF -- "$needle" "$f"; then
    fail "frozen-seam: $f still hard-codes $what ($needle)"
  else
    pass "frozen-seam: $f no longer hard-codes $what"
  fi
}
seam_check apps/macos/Sources/FastMD/RuntimeLogger.swift 'Library/Logs/FastMD' "the log directory"
seam_check apps/macos/Sources/FastMD/AppDelegate.swift '"FastMD"' "the product name"

# 5. Skeleton manifests, licenses, sync cursors, salvage manifest.
if python3 - >"$work/manifests.log" 2>&1 <<'PY'
import json, os, re, sys

problems = []
def bad(msg): problems.append(msg)
def load(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, ValueError) as e:
        bad(f"{path}: {e}")
        return None
def read(path):
    try:
        return open(path, encoding="utf-8", errors="replace").read()
    except OSError:
        bad(f"{path} missing")
        return None

MIT = re.compile(r"Permission is hereby granted, free of charge", re.I)

mp = load("mallard/package.json")
if isinstance(mp, dict) and mp.get("license") != "MIT":
    bad(f"mallard/package.json license must be MIT, got {mp.get('license')!r}")
t = read("mallard/LICENSE")
if t is not None and not (re.search(r"\bMIT License\b", t) and MIT.search(t)):
    bad("mallard/LICENSE is not the MIT license text")

cp = load("closed/package.json")
if isinstance(cp, dict):
    if cp.get("private") is not True:
        bad("closed/package.json must set \"private\": true")
    lic = str(cp.get("license", ""))
    if not lic or "MIT" in lic.upper():
        bad(f"closed/package.json license must be proprietary, got {lic!r}")
t = read("closed/LICENSE")
if t is not None and (MIT.search(t) or re.search(r"\bMIT License\b", t) or not t.strip()):
    bad("closed/LICENSE must be a non-empty proprietary license, not MIT")

rp = load("package.json")
if isinstance(rp, dict):
    ws = rp.get("workspaces")
    if isinstance(ws, dict):
        ws = ws.get("packages")
    if not isinstance(ws, list) or not ws or not all(isinstance(w, str) for w in ws):
        bad("root package.json must declare a non-empty npm workspaces list")
    elif any(w.lstrip("./").startswith("closed") for w in ws):
        bad("root package.json workspaces must not include closed/ (open workspace carries no closed package)")

op = load("sync/open_projection.json")
if isinstance(op, dict):
    ex = op.get("exclude")
    norm = sorted(str(e).strip("/") for e in ex) if isinstance(ex, list) else None
    want = sorted(["closed", "Docs/refactor", "Docs/zenlayout", "sync"])
    if norm != want:
        bad(f"sync/open_projection.json 'exclude' must be exactly {want}, got {ex!r}")
elif op is not None:
    bad("sync/open_projection.json must be an object with an 'exclude' list")

pins = load("sync/upstream_pins.json")
def pinned(node):
    if isinstance(node, str):
        return node == "mermaid@11.14.0"
    if isinstance(node, list):
        return any(pinned(x) for x in node)
    if isinstance(node, dict):
        for k, v in node.items():
            if k == "mermaid" and (v == "11.14.0" or (isinstance(v, dict) and v.get("version") == "11.14.0")):
                return True
            if pinned(v):
                return True
    return False
if pins is not None and not pinned(pins):
    bad("sync/upstream_pins.json does not pin mermaid@11.14.0")

sm = load("closed/salvage/mallard-salvage-manifest.json")
if sm is not None:
    entries = sm
    if isinstance(sm, dict):
        entries = next((sm[k] for k in ("entries", "files") if isinstance(sm.get(k), list)), None)
    if not isinstance(entries, list):
        bad("salvage manifest must be a list or an object with an 'entries' list")
    else:
        paths = []
        for e in entries:
            if not (isinstance(e, dict) and isinstance(e.get("path"), str) and e["path"]
                    and isinstance(e.get("sha256"), str) and re.fullmatch(r"[0-9a-f]{64}", e["sha256"])):
                bad(f"salvage manifest entry lacks path/sha256: {e!r}"[:200]); continue
            paths.append(e["path"])
        if len(entries) != 182:
            bad(f"salvage manifest must have exactly 182 entries, has {len(entries)}")
        if len(paths) != len(set(paths)):
            bad("salvage manifest paths are not unique")

for m in problems:
    print(m)
sys.exit(1 if problems else 0)
PY
then
  pass "mallard/ + closed/ skeletons and licenses, root workspaces, sync cursors, 182-entry salvage manifest"
else
  while IFS= read -r line; do fail "$line"; done <"$work/manifests.log"
fi

# --post, part 2: salvage hashes against the legacy archive tag.
if ((POST)); then
  LEGACY="${LEGACY_MALLARD_REPO:-$HOME/Github/mallard}"
  if python3 - "$LEGACY" >"$work/salvage.log" 2>&1 <<'PY'
import hashlib, json, subprocess, sys
legacy = sys.argv[1]
tag = "archive/pre-open-refactor-v0"
problems = []
if subprocess.run(["git", "-C", legacy, "rev-parse", "--verify", "--quiet", f"refs/tags/{tag}^{{commit}}"],
                  capture_output=True).returncode != 0:
    print(f"legacy repo tag {tag} does not resolve in LEGACY_MALLARD_REPO"); sys.exit(1)
try:
    sm = json.load(open("closed/salvage/mallard-salvage-manifest.json", encoding="utf-8"))
except (OSError, ValueError) as e:
    print(f"salvage manifest unreadable: {e}"); sys.exit(1)
entries = sm if isinstance(sm, list) else next((sm[k] for k in ("entries", "files") if isinstance(sm.get(k), list)), [])
for e in entries:
    r = subprocess.run(["git", "-C", legacy, "show", f"{tag}:{e.get('path')}"], capture_output=True)
    if r.returncode != 0:
        problems.append(f"{e.get('path')}: not present at {tag}")
    elif hashlib.sha256(r.stdout).hexdigest() != e.get("sha256"):
        problems.append(f"{e.get('path')}: sha256 differs from {tag}")
if len(entries) != 182:
    problems.append(f"expected 182 salvage entries, found {len(entries)}")
for p in problems:
    print(p)
sys.exit(1 if problems else 0)
PY
  then
    pass "182 salvage hashes match the legacy archive tag"
  else
    while IFS= read -r line; do fail "salvage: $line"; done < <(head -n 20 "$work/salvage.log")
  fi
fi

mode=pre-commit
((POST)) && mode=post
if ((fails == 0)); then
  echo "FM-M-03 gate ($mode): PASS"
else
  echo "FM-M-03 gate ($mode): FAIL ($fails check(s) failed)"
  exit 1
fi
