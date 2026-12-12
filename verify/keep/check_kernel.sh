#!/usr/bin/env bash
# macOS kernel non-regression check (CANON-SECURITY-NONREGRESSION, canon J-10). Written by FM-M-02.
# Run from anywhere inside the repository. No network, no skip switches.
#  1. hashes: the 9 kernel files match verify/keep/kernel_files.sha256 byte for byte;
#  2. tests:  `swift test list` discovers each of the 11 tests in kernel_tests.txt and
#             `swift test --filter` runs all 11 and every one of them passes;
#  3. symbols: every line of kernel_symbols.txt ("<path> | <declaration>") is present verbatim in the
#             Swift symbol graph of a fresh `swift build` (-emit-symbol-graph, internal access level),
#             i.e. the non-kernel symbols the kernel and its tests compile against keep their exact
#             signatures. Compilation of the tests in step 2 independently proves they still resolve.
set -euo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

fails=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
KEEP=verify/keep
names() { grep -vE '^\s*(#|$)' "$1"; }

# 1. hashes
if out=$(python3 - "$KEEP/kernel_files.sha256" <<'PY'
import hashlib, re, sys
bad = []
lines = [l.rstrip("\n") for l in open(sys.argv[1]) if l.strip() and not l.startswith("#")]
for l in lines:
    m = re.fullmatch(r"([0-9a-f]{64}) [ *](\S+)", l)
    if not m:
        bad.append(f"malformed line {l!r}"); continue
    try:
        if hashlib.sha256(open(m.group(2), "rb").read()).hexdigest() != m.group(1):
            bad.append(f"hash changed: {m.group(2)}")
    except OSError:
        bad.append(f"missing: {m.group(2)}")
if len(lines) != 9:
    bad.append(f"expected 9 entries, found {len(lines)}")
print("; ".join(bad)); sys.exit(1 if bad else 0)
PY
); then pass "9 kernel file hashes unchanged"; else fail "kernel hashes: $out"; fi

# 2. tests: discovery + execution of exactly the frozen 11
TESTS=$(names "$KEEP/kernel_tests.txt" | tr -d ' ')
count=$(printf '%s\n' "$TESTS" | grep -c . || true)
if ((count != 11)); then fail "kernel_tests.txt must list 11 tests (found $count)"; fi
if (cd apps/macos && swift test list) >"$work/list.log" 2>&1; then
  missing=""
  for t in $TESTS; do grep -qE "(^|[./])${t}\(\)" "$work/list.log" || missing="$missing $t"; done
  if [[ -n "$missing" ]]; then fail "swift test list does not discover:$missing"; else pass "swift test list discovers all 11 kernel tests"; fi
else
  fail "swift test list failed: $(tail -n 3 "$work/list.log" | tr '\n' ' ')"
fi
filter=$(printf '%s\n' "$TESTS" | paste -sd '|' -)
if (cd apps/macos && swift test --filter "($filter)\\(") >"$work/test.log" 2>&1; then
  passed=0; notpassed=""
  for t in $TESTS; do
    if grep -qE "Test ${t}\(\) passed" "$work/test.log"; then passed=$((passed + 1)); else notpassed="$notpassed $t"; fi
  done
  if ((passed == 11)); then pass "11/11 kernel tests passed"; else fail "kernel tests without a pass record:$notpassed"; fi
else
  fail "swift test --filter <kernel tests> failed: $(grep -E 'failed|error:' "$work/test.log" | head -n 3 | tr '\n' ' ')"
fi

# 3. symbol signatures from the compiler's symbol graph
if (cd apps/macos && swift build --scratch-path "$work/build" -Xswiftc -emit-symbol-graph \
      -Xswiftc -emit-symbol-graph-dir -Xswiftc "$work/sg" \
      -Xswiftc -symbol-graph-minimum-access-level -Xswiftc internal) >"$work/build.log" 2>&1; then
  if out=$(python3 - "$work/sg/FastMD.symbols.json" "$KEEP/kernel_symbols.txt" <<'PY'
import json, sys
graph = json.load(open(sys.argv[1]))["symbols"]
have = {(".".join(s["pathComponents"]), "".join(f["spelling"] for f in s.get("declarationFragments", []))) for s in graph}
want = [l.rstrip("\n") for l in open(sys.argv[2]) if l.strip() and not l.startswith("#")]
missing = []
for l in want:
    path, _, decl = (x.strip() for x in l.partition(" | "))
    if (path, decl) not in have:
        missing.append(path)
print(f"{len(want)} symbols checked" if not missing else "changed or missing: " + ", ".join(missing))
sys.exit(1 if missing or not want else 0)
PY
); then pass "kernel-referenced symbol signatures unchanged ($out)"; else fail "kernel symbols $out"; fi
else
  fail "swift build (symbol graph) failed: $(grep -E 'error:' "$work/build.log" | head -n 3 | tr '\n' ' ')"
fi

if ((fails == 0)); then echo "check_kernel: PASS"; else echo "check_kernel: FAIL ($fails check(s) failed)"; exit 1; fi
