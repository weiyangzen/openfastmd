"""Shared helpers for tools/fm_gates guards (python3 stdlib only, deterministic, no network).

Guard CLI convention: ``<guard> <root> [path ...]``
  * no paths and <root> is a git work-tree top level -> scan tracked + untracked-not-ignored files;
  * no paths otherwise (e.g. a fixture directory)    -> walk every file under <root>;
  * explicit paths (relative to <root>)              -> walk those paths fully, ignored files included
    (so build outputs such as ui/dist can be scanned).
Violations print as ``path:line: [rule] message``; exit 1 when any, 2 on usage/environment errors.
"""
import functools
import os
import re
import subprocess
import sys

SKIP_DIRS = {".git", "node_modules", ".build", "target", ".gradle", "DerivedData", ".swiftpm", "__pycache__"}
# Planted-violation fixtures of the guards themselves are never part of a real scan.
FIXTURE_PREFIX = "tools/fm_gates/fixtures/"
PRIVATE_PREFIXES = ("closed/", "Docs/refactor/", "Docs/zenlayout/", "sync/")
GUARDS_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HUB_ROOT = os.path.dirname(os.path.dirname(GUARDS_DIR))


def die(msg, code=2):
    sys.stderr.write(msg.rstrip() + "\n")
    sys.exit(code)


def git_toplevel(path):
    try:
        out = subprocess.run(["git", "-C", path, "rev-parse", "--show-toplevel"],
                             capture_output=True, text=True, check=True).stdout.strip()
        return os.path.realpath(out)
    except (subprocess.CalledProcessError, FileNotFoundError):
        return None


@functools.lru_cache(maxsize=None)
def is_repo_root(root):
    return git_toplevel(root) == os.path.realpath(root)


def _walk(base, rel_prefix=""):
    out = []
    if os.path.isfile(base):
        return [rel_prefix.rstrip("/")]
    for dirpath, dirnames, filenames in os.walk(base):
        dirnames[:] = sorted(d for d in dirnames if d not in SKIP_DIRS)
        for f in sorted(filenames):
            full = os.path.join(dirpath, f)
            rel = os.path.relpath(full, base)
            out.append(os.path.join(rel_prefix, rel) if rel_prefix else rel)
    return out


def list_files(root, paths=None):
    """Return sorted repo-relative (posix) file paths according to the CLI convention."""
    root = os.path.abspath(root)
    if not os.path.isdir(root):
        die(f"not a directory: {root}")
    files = []
    if paths:
        for p in paths:
            full = os.path.join(root, p)
            if not os.path.exists(full):
                continue
            found = _walk(full, p.rstrip("/"))
            if not p.startswith(FIXTURE_PREFIX):
                found = [f for f in found if not f.replace(os.sep, "/").startswith(FIXTURE_PREFIX)]
            files.extend(found)
    elif is_repo_root(root):
        out = subprocess.run(["git", "-C", root, "ls-files", "-z", "-co", "--exclude-standard"],
                             capture_output=True, check=True).stdout.decode("utf-8", "replace")
        files = [f for f in out.split("\0") if f and os.path.isfile(os.path.join(root, f))]
        files = [f for f in files if not f.startswith(FIXTURE_PREFIX)]
        files = [f for f in files if not set(f.split("/")[:-1]) & SKIP_DIRS]
    else:
        files = _walk(root)
    return sorted(set(f.replace(os.sep, "/") for f in files))


def read_text(root, rel, limit=8 * 1024 * 1024):
    """File text or None for binary/oversized files."""
    full = os.path.join(root, rel)
    try:
        if os.path.getsize(full) > limit:
            return None
        data = open(full, "rb").read()
    except OSError:
        return None
    if b"\0" in data[:8192]:
        return None
    return data.decode("utf-8", "replace")


def open_projection(rel):
    return not rel.startswith(PRIVATE_PREFIXES)


class Report:
    def __init__(self, name):
        self.name = name
        self.items = []

    def add(self, rel, line, rule, msg):
        self.items.append((rel, line, rule, msg))

    def finish(self, checked=None):
        for rel, line, rule, msg in self.items:
            print(f"{rel}:{line}: [{rule}] {msg}")
        extra = f", {checked} file(s) checked" if checked is not None else ""
        print(f"{self.name}: {len(self.items)} violation(s){extra}")
        sys.exit(1 if self.items else 0)


def parse_cli(argv, usage):
    args = argv[1:]
    if not args or args[0] in ("-h", "--help"):
        die(usage)
    return os.path.abspath(args[0]), [a for a in args[1:] if a]


def line_of(text, idx):
    return text.count("\n", 0, idx) + 1


def strip_comments_c(text):
    """Blank out /* */ and // comments while keeping offsets/line numbers (rough, string-unaware)."""
    text = re.sub(r"/\*.*?\*/", lambda m: re.sub(r"[^\n]", " ", m.group(0)), text, flags=re.S)
    return re.sub(r"(?m)(^|[^:\"'])//[^\n]*", lambda m: m.group(1) + " " * (len(m.group(0)) - len(m.group(1))), text)


# ---------------------------------------------------------------- blueprint helpers
def blueprint_dir(root):
    for base in (root, HUB_ROOT):
        d = os.path.join(base, "Docs", "refactor")
        if os.path.isdir(d):
            return d
    return None


def blueprint_items(bp_dir):
    """{item_id: {"budget": int|None, "owned_paths": [..], "tier": str, "title": str}} from FM_*_Blueprint.md."""
    items = {}
    if not bp_dir:
        return items
    bp_files = []
    for cur_root, dirs, files in os.walk(bp_dir):
        dirs.sort()
        for name in sorted(files):
            if name.startswith("FM_") and name.endswith("_Blueprint.md"):
                bp_files.append(os.path.join(cur_root, name))
    for path in bp_files:
        cur = None
        for line in open(path, encoding="utf-8"):
            m = re.match(r"^- \[.\] \[([A-Z][A-Z0-9]*-[A-Z]+-\d{2})\]\s*(.*)", line)
            if m:
                cur = m.group(1)
                if cur in items:
                    raise ValueError(f"duplicate blueprint item id: {cur}")
                items[cur] = {"budget": None, "owned_paths": [], "tier": None, "title": m.group(2).strip()}
                continue
            if cur is None:
                continue
            m = re.match(r"^  - budget:\s*loc<(\d+)", line)
            if m:
                items[cur]["budget"] = int(m.group(1))
            m = re.match(r"^  - owned_paths:\s*(.+)$", line)
            if m:
                items[cur]["owned_paths"] = [p.strip() for p in m.group(1).split(",") if p.strip()]
            m = re.match(r"^  - tier:\s*(\S+)", line)
            if m:
                items[cur]["tier"] = m.group(1)
    return items


def closed_preset_ids(root):
    """Closed preset ids, read at run time from the private FM-S-01 blueprint entry (never stored in
    the open tree) plus an optional private word list closed/fm_gates/closed_symbols.txt."""
    ids = set()
    d = blueprint_dir(root)
    if d and os.path.isfile(os.path.join(d, "FM_ClosedStudio_Leaf_Blueprint.md")):
        text = open(os.path.join(d, "FM_ClosedStudio_Leaf_Blueprint.md"), encoding="utf-8").read()
        m = re.search(r"\[FM-S-01\].*?预设（(.*?)等", text, re.S)
        if m:
            # `minimal` is too generic to be a closed-only symbol and is deliberately not scanned.
            ids.update(t for t in re.findall(r"`([a-z0-9]+(?:-[a-z0-9]+)*)`", m.group(1)) if t != "minimal")
    for base in (root, HUB_ROOT):
        wl = os.path.join(base, "closed", "fm_gates", "closed_symbols.txt")
        if os.path.isfile(wl):
            ids.update(l.strip() for l in open(wl, encoding="utf-8") if l.strip() and not l.startswith("#"))
    return sorted(ids)
