#!/usr/bin/env bash
# Gate for master#FM-M-02 (written by FM-M-01; the FM-M-02 implementer must not edit it).
# Run from the repository root. No network, no skip switches.
#
# Contract this gate enforces:
#  1. Every stack item except FM-M-01/02/03 has its oracle at verify/gates/fm/<ID>.sh, executable,
#     syntactically valid, free of skip switches, personal paths and IPv4 literals. The item list is
#     parsed from Docs/refactor/FM_*_Blueprint.md ("- [.] [ID] ..." + "  - oracle: ...") and must be 43.
#  2. Shared guards are executables at tools/fm_gates/guards/<name>. Guard CLI: `<guard> <root>` scans
#     <root> (default: the repo root) and exits non-zero on any violation. Each guard has a planted
#     violation fixture at tools/fm_gates/fixtures/<name>/violation/ and a clean fixture at
#     tools/fm_gates/fixtures/<name>/clean/. This gate runs both itself.
#  3. tools/fm_gates/selfcheck.sh exists, is executable and exits 0 (it runs every guard on both
#     fixtures and asserts FAIL on violation / PASS on clean).
#  4. verify/keep/kernel_files.sha256 (sha256sum format) lists exactly the 9 macOS kernel files and
#     matches disk; verify/keep/kernel_tests.txt lists exactly the 11 frozen kernel tests;
#     verify/keep/kernel_symbols.txt is non-empty.
#  5. mallard/conformance/manifest.json: {"upstream": "mermaid@11.14.0",
#     "differ": "<repo-relative executable>",
#     "diagrams": {"<upstream id>": ["<path relative to mallard/conformance/>", ...], ...},
#     "topology": {"<type>": {"valid": [...], "invalid": [...]}, ...}}
#     covering all 30 ids of canon/mermaid_gap_matrix.md section 0 and the topology primitives of
#     canon/agent_topology_spec.md; every listed file exists.
set -euo pipefail

cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

GUARDS=(file_loc_cap budget_tally artifact_chroma head_leak_scan closed_symbol_scan
        pointer_trigger_scan dep_graph_guard cell_specific_source_scan commit_domain_guard
        no_source_text_assertion offline_csp_check)

fails=0
pass() { printf 'PASS  %s\n' "$1"; }
fail() { printf 'FAIL  %s\n' "$1"; fails=$((fails + 1)); }

tmp=$(mktemp)
trap 'rm -f "$tmp"' EXIT

# 1, 4, 5: static manifests (python3 stdlib only).
if python3 - >"$tmp" 2>&1 <<'PY'
import glob, hashlib, json, os, re, subprocess, sys

problems = []
def bad(msg): problems.append(msg)

# 1. Per-item gates derived from the blueprints.
items = []
for bp in sorted(glob.glob("Docs/refactor/FM_*_Blueprint.md")):
    current = None
    for line in open(bp, encoding="utf-8"):
        m = re.match(r"^- \[.\] \[([A-Z]+-[A-Z]+-\d{2})\]", line)
        if m:
            current = m.group(1)
            items.append([current, None])
            continue
        m = re.match(r"^  - oracle:\s*(\S+)\s*$", line)
        if m and current and items[-1][0] == current and items[-1][1] is None:
            items[-1][1] = m.group(1)
ids = [i for i, _ in items]
if len(ids) != 43 or len(set(ids)) != 43:
    bad(f"expected 43 unique stack items in the blueprints, parsed {len(ids)} ({len(set(ids))} unique)")
skip_re = re.compile(r"\b[A-Z0-9_]*SKIP[A-Z0-9_]*\b|--skip\b|\bFM_GATE_(BYPASS|FORCE)\b")
ipv4 = re.compile(r"(?<![\d.])(?:\d{1,3}\.){3}\d{1,3}(?![\d.])")
home = re.compile("/" + "Users" + r"/[A-Za-z0-9._-]+|/" + "home" + r"/[A-Za-z0-9._-]+")
gated = 0
for item, oracle in items:
    if item in {"FM-M-01", "FM-M-02", "FM-M-03"}:
        continue
    want = f"verify/gates/fm/{item}.sh"
    if oracle != want:
        bad(f"{item}: oracle is {oracle!r}, expected {want}")
    if not os.path.isfile(want):
        bad(f"{item}: gate {want} missing"); continue
    if not os.access(want, os.X_OK):
        bad(f"{item}: gate {want} not executable")
    if subprocess.run(["bash", "-n", want], capture_output=True).returncode != 0:
        bad(f"{item}: gate {want} fails bash -n")
    text = open(want, encoding="utf-8", errors="replace").read()
    if skip_re.search(text):
        bad(f"{item}: gate {want} contains a skip/bypass switch")
    if ipv4.search(text) or home.search(text):
        bad(f"{item}: gate {want} contains an IPv4 literal or personal home path")
    gated += 1
if gated != 40:
    bad(f"expected 40 per-item gates (43 items minus FM-M-01/02/03), checked {gated}")

# 4. Frozen kernel manifests.
KERNEL = {f"{n}.swift" for n in ("AppDelegate", "FinderSelectionResolver", "SpaceKeyMonitor",
          "FinderPreviewCoordinator", "MarkdownDocumentPolicy", "LocalAssetSchemeHandler",
          "PreviewDocumentStore", "RuntimeLogger", "AccessibilityPermissionManager")}
KERNEL_DIR = "apps/macos/Sources/FastMD"
def manifest_lines(path):
    try:
        return [l.rstrip("\n") for l in open(path, encoding="utf-8")
                if l.strip() and not l.lstrip().startswith("#")]
    except OSError:
        bad(f"{path} missing"); return None

lines = manifest_lines("verify/keep/kernel_files.sha256")
if lines is not None:
    seen = set()
    for l in lines:
        m = re.fullmatch(r"([0-9a-f]{64}) [ *](\S+)", l)
        if not m:
            bad(f"kernel_files.sha256: not sha256sum format: {l!r}"); continue
        digest, path = m.groups()
        if os.path.dirname(path) != KERNEL_DIR or os.path.basename(path) not in KERNEL:
            bad(f"kernel_files.sha256: unexpected entry {path}"); continue
        seen.add(os.path.basename(path))
        try:
            actual = hashlib.sha256(open(path, "rb").read()).hexdigest()
        except OSError:
            bad(f"kernel_files.sha256: {path} missing on disk"); continue
        if actual != digest:
            bad(f"kernel_files.sha256: hash mismatch for {path}")
    if len(lines) != 9 or seen != KERNEL:
        bad(f"kernel_files.sha256 must list exactly the 9 kernel files, missing {sorted(KERNEL - seen)}")

KERNEL_TESTS = {
    "finderSelectionSnapshotBlocksPreviewTriggersWhileFinderEditsText",
    "finderSelectionRequiresExactlyOneItem",
    "markdownDocumentPolicyRejectsUnsupportedAndInvalidInputs",
    "markdownDocumentPolicyRejectsOversizedDocuments",
    "markdownDocumentPolicyPreventsOverwritingExternalChanges",
    "localAssetSchemeHandlerConfinesRequestsToDocumentDirectory",
    "previewDocumentLoaderCapturesPreviewMetadata",
    "previewDocumentCacheDropsSnapshotsAfterTheSourceFileChanges",
    "previewPanelTopChromeDragRegionTracksTheToolbarBand",
    "previewPanelTopChromeDragRegionClampsForShortWindows",
    "previewPanelTopChromeDragRegionExcludesManualPinControl",
}
lines = manifest_lines("verify/keep/kernel_tests.txt")
if lines is not None:
    names = [l.strip() for l in lines]
    if len(names) != 11 or set(names) != KERNEL_TESTS:
        bad(f"kernel_tests.txt must list exactly the 11 frozen kernel tests; extra={sorted(set(names) - KERNEL_TESTS)} missing={sorted(KERNEL_TESTS - set(names))}")
    try:
        tests = open("apps/macos/Tests/FastMDTests/FastMDTests.swift", encoding="utf-8").read()
        for n in names:
            if not re.search(r"\bfunc\s+" + re.escape(n) + r"\s*\(", tests):
                bad(f"kernel_tests.txt: {n} not found in FastMDTests.swift")
    except OSError:
        bad("apps/macos/Tests/FastMDTests/FastMDTests.swift missing")

lines = manifest_lines("verify/keep/kernel_symbols.txt")
if lines is not None and not lines:
    bad("verify/keep/kernel_symbols.txt is empty")

# 5. Conformance corpus manifest.
try:
    gap = open("Docs/refactor/canon/mermaid_gap_matrix.md", encoding="utf-8").read()
    m = re.search(r"<!-- upstream-diagram-ids:begin -->(.*?)<!-- upstream-diagram-ids:end -->", gap, re.S)
    UPSTREAM_IDS = set(re.sub(r"```\w*", " ", m.group(1)).split()) if m else set()
except OSError:
    UPSTREAM_IDS = set()
if len(UPSTREAM_IDS) != 30:
    bad(f"canon/mermaid_gap_matrix.md section 0 must enumerate 30 upstream ids, found {len(UPSTREAM_IDS)}")
TOPOLOGY = {"tree", "behaviorTree", "searchTree", "matrix", "dag", "hypergraph", "petriNet", "wiringDiagram"}
base = "mallard/conformance"
try:
    man = json.load(open(os.path.join(base, "manifest.json"), encoding="utf-8"))
except (OSError, ValueError) as e:
    bad(f"{base}/manifest.json: {e}"); man = None
if isinstance(man, dict):
    if man.get("upstream") != "mermaid@11.14.0":
        bad(f"manifest upstream must be 'mermaid@11.14.0', got {man.get('upstream')!r}")
    differ = man.get("differ")
    if not isinstance(differ, str) or not os.path.isfile(differ) or not os.access(differ, os.X_OK):
        bad(f"manifest differ {differ!r} is not an executable file (repo-relative)")
    diagrams = man.get("diagrams") if isinstance(man.get("diagrams"), dict) else {}
    missing = sorted(UPSTREAM_IDS - {k for k, v in diagrams.items() if isinstance(v, list) and v})
    if missing:
        bad(f"manifest lacks corpus files for upstream ids: {missing}")
    listed = [p for v in diagrams.values() if isinstance(v, list) for p in v]
    topo = man.get("topology") if isinstance(man.get("topology"), dict) else {}
    for t in sorted(TOPOLOGY):
        rec = topo.get(t) if isinstance(topo.get(t), dict) else {}
        for kind in ("valid", "invalid"):
            files = rec.get(kind)
            if not isinstance(files, list) or not files:
                bad(f"manifest topology.{t}.{kind} needs at least one corpus file")
            else:
                listed += files
    for p in listed:
        if not isinstance(p, str) or os.path.isabs(p) or ".." in p.split("/") or not os.path.isfile(os.path.join(base, p)):
            bad(f"manifest lists missing or out-of-tree corpus file {p!r}")

for msg in problems:
    print(msg)
sys.exit(1 if problems else 0)
PY
then
  pass "40 per-item gates, verify/keep manifests, mallard/conformance manifest"
else
  while IFS= read -r line; do fail "$line"; done <"$tmp"
fi

# 2. Guards and their self-proof fixtures, exercised directly by this gate.
for g in "${GUARDS[@]}"; do
  exe="tools/fm_gates/guards/$g"
  fx="tools/fm_gates/fixtures/$g"
  if [[ ! -f "$exe" || ! -x "$exe" ]]; then
    fail "guard $exe missing or not executable"
    continue
  fi
  if [[ ! -d "$fx/violation" || ! -d "$fx/clean" ]]; then
    fail "guard $g lacks $fx/violation and/or $fx/clean"
    continue
  fi
  if "$exe" "$fx/violation" >/dev/null 2>&1; then
    fail "guard $g PASSED on its planted-violation fixture"
  elif ! "$exe" "$fx/clean" >/dev/null 2>&1; then
    fail "guard $g FAILED on its clean fixture"
  else
    pass "guard $g fails on violation, passes on clean"
  fi
done

# 3. Guard self-check entry point.
if [[ -f tools/fm_gates/selfcheck.sh && -x tools/fm_gates/selfcheck.sh ]]; then
  if tools/fm_gates/selfcheck.sh >"$tmp" 2>&1; then
    pass "tools/fm_gates/selfcheck.sh exits 0"
  else
    fail "tools/fm_gates/selfcheck.sh exited non-zero: $(tail -n 5 "$tmp" | tr '\n' ' ')"
  fi
else
  fail "tools/fm_gates/selfcheck.sh missing or not executable"
fi

if ((fails == 0)); then
  echo "FM-M-02 gate: PASS"
else
  echo "FM-M-02 gate: FAIL ($fails check(s) failed)"
  exit 1
fi
