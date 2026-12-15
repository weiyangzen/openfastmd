#!/usr/bin/env bash
# Bidirectional complement-projection sync between the hub and weiyangzen/openfastmd (MIT).
# Exclusions are read exclusively from sync/open_projection.json.
# Subcommands:
#   Scripts/sync_openfastmd.sh export-check
#   Scripts/sync_openfastmd.sh push [--dry-run]
#   Scripts/sync_openfastmd.sh pull-community --pr <N>
set -euo pipefail

ROOT=$(git rev-parse --show-toplevel)
PROJ="$ROOT/sync/open_projection.json"
PINS="$ROOT/sync/upstream_pins.json"
REPO_KEY="weiyangzen/openfastmd"
REMOTE="${FASTMD_SYNC_OPENFASTMD_REMOTE:-git@github.com:weiyangzen/openfastmd.git}"
CONFIRM="${FASTMD_SYNC_CONFIRM:-}"
REGRESSION_CMD="${FASTMD_SYNC_REGRESSION_CMD:-}"

die() { printf 'sync_openfastmd: %s\n' "$*" >&2; exit 1; }
log() { printf '==> [openfastmd-sync] %s\n' "$*"; }

usage() {
  sed -n '3,7p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-2}"
}

[[ -f "$PROJ" ]] || die "sync/open_projection.json not found (must run from the primary hub repository)"

export_check() {
  local tmp exp
  tmp=$(mktemp -d)
  exp="$tmp/openfastmd"
  trap 'rm -rf "$tmp"' RETURN
  mkdir -p "$exp"

  log "building complement projection and running mechanical single-distinction git diff proof"
  python3 - "$ROOT" "$PROJ" "$exp" <<'PY'
import json, os, shutil, subprocess, sys

root, proj_path, dst = sys.argv[1], sys.argv[2], sys.argv[3]
cfg = json.load(open(proj_path, encoding="utf-8"))
excludes = [e.rstrip("/") for e in cfg.get("exclude", [])]

def is_excluded(rel: str) -> bool:
    for ex in excludes:
        if rel == ex or rel.startswith(ex + "/"):
            return True
    return False

# 1. Mechanical single-distinction tree diff proof on HEAD
idx_file = os.path.join(os.path.dirname(dst), "proj.index")
env = dict(os.environ, GIT_INDEX_FILE=idx_file)
subprocess.run(["git", "-C", root, "read-tree", "HEAD"], check=True, env=env)
subprocess.run(["git", "-C", root, "rm", "-q", "-rf", "--cached", "--ignore-unmatch", "--", *excludes], check=True, env=env)
proj_tree = subprocess.check_output(["git", "-C", root, "write-tree"], text=True, env=env).strip()
os.unlink(idx_file)

pathspecs = [".", *[f":!{ex}" for ex in excludes]]
subprocess.run(["git", "-C", root, "diff", "--quiet", proj_tree, "HEAD", "--", *pathspecs], check=True)

# 2. Materialize working tree (tracked + untracked non-ignored) minus exclusions
files = subprocess.check_output(
    ["git", "-C", root, "ls-files", "-co", "--exclude-standard"],
    text=True,
).splitlines()
for rel in files:
    if not rel or is_excluded(rel):
        continue
    src = os.path.join(root, rel)
    if not os.path.isfile(src):
        continue
    out = os.path.join(dst, rel)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    shutil.copy2(src, out)

for ex in excludes:
    if os.path.exists(os.path.join(dst, ex)):
        raise SystemExit(f"excluded path leaked into export: {ex}")
PY

  [[ -f "$exp/LICENSE" ]] || die "missing LICENSE in exported openfastmd tree"
  grep -qi "MIT License" "$exp/LICENSE" || die "exported openfastmd LICENSE is not MIT"
  [[ -f "$exp/package.json" && -f "$exp/packages/edition-wiring/package.json" && -f "$exp/mallard/meta/package.json" ]] || die "missing open workspace packages"

  git -C "$exp" init -q -b main

  log "running leak, symbol, and dependency graph guards on exported openfastmd tree"
  "$ROOT/tools/fm_gates/guards/head_leak_scan" "$exp"
  "$ROOT/tools/fm_gates/guards/closed_symbol_scan" "$exp"
  "$ROOT/tools/fm_gates/guards/dep_graph_guard" "$exp"

  log "verifying standalone open workspace tests inside exported openfastmd tree"
  (
    cd "$exp"
    if [[ -d "$ROOT/node_modules" ]]; then
      python3 - "$ROOT/node_modules" "$exp" <<'PY_LINK'
import glob, json, os, sys
src_nm, exp = sys.argv[1], sys.argv[2]
dst_nm = os.path.join(exp, "node_modules")
os.makedirs(dst_nm, exist_ok=True)
for name in os.listdir(src_nm):
    if name.startswith(".") or name in ("@fastmd", "@mallard"):
        continue
    s = os.path.join(src_nm, name)
    if name.startswith("@") and os.path.isdir(s) and not os.path.islink(s):
        scope_dst = os.path.join(dst_nm, name)
        os.makedirs(scope_dst, exist_ok=True)
        for sub in os.listdir(s):
            if sub.startswith("."):
                continue
            sp = os.path.join(s, sub)
            dp = os.path.join(scope_dst, sub)
            if not os.path.exists(dp):
                os.symlink(sp, dp)
    else:
        d = os.path.join(dst_nm, name)
        if not os.path.exists(d):
            os.symlink(s, d)
root_pkg = json.load(open(os.path.join(exp, "package.json"), encoding="utf-8"))
for pattern in root_pkg.get("workspaces", []):
    for ws_dir in sorted(glob.glob(os.path.join(exp, pattern))):
        pjson = os.path.join(ws_dir, "package.json")
        if not os.path.isfile(pjson):
            continue
        meta = json.load(open(pjson, encoding="utf-8"))
        pkg_name = meta["name"]
        target = os.path.join(dst_nm, *pkg_name.split("/"))
        os.makedirs(os.path.dirname(target), exist_ok=True)
        if os.path.lexists(target):
            os.unlink(target)
        os.symlink(ws_dir, target)
PY_LINK
    else
      npm install --offline --no-audit --no-fund --ignore-scripts >/dev/null
    fi
    export PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH"
    for ws in mallard/packages/scene mallard/dialects/math packages/platform/fastmd-diagram-port packages/surfaces/open-bw packages/edition-wiring packages/endpoints/desktop/ui-host packages/endpoints/desktop/history packages/endpoints/desktop/web mallard/meta; do
      npm test --workspace "$ws" >/dev/null
    done
  )
  log "export-check PASS"
}

compute_pending_and_push() {
  python3 - "$ROOT" "$PROJ" "$PINS" "$REPO_KEY" "$REMOTE" "$1" <<'PY'
import json, os, subprocess, sys, tempfile

root, proj_path, pins_path, repo_key, remote, mode = sys.argv[1:]
cfg = json.load(open(proj_path, encoding="utf-8"))
excludes = [e.rstrip("/") for e in cfg.get("exclude", [])]
continue_after = cfg.get("continue_after")

def git(*args, check=True, env=None, input_text=None):
    merged = dict(os.environ)
    if env:
        merged.update(env)
    return subprocess.run(
        ["git", "-C", root, *args],
        text=True,
        input=input_text,
        capture_output=True,
        check=check,
        env=merged,
    )

def projected_tree(commit_sha: str) -> str:
    fd, idx = tempfile.mkstemp(prefix="fm-proj-idx-")
    os.close(fd)
    os.unlink(idx)
    try:
        env = {"GIT_INDEX_FILE": idx}
        git("read-tree", commit_sha, env=env)
        git("rm", "-q", "-rf", "--cached", "--ignore-unmatch", "--", *excludes, env=env)
        return git("write-tree", env=env).stdout.strip()
    finally:
        if os.path.exists(idx):
            os.unlink(idx)

pins = json.load(open(pins_path, encoding="utf-8"))
entry = pins.setdefault("repos", {}).setdefault(repo_key, {})
last_exp = entry.get("last_exported_commit")

head = git("rev-parse", "HEAD").stdout.strip()
head_tree = projected_tree(head)

remote_head = None
ls_r = git("ls-remote", "--heads", remote, "refs/heads/main", check=False)
if ls_r.returncode == 0 and ls_r.stdout.strip():
    remote_head = ls_r.stdout.strip().split()[0]

pathspecs = ["--", ".", *[f":!{ex}" for ex in excludes]]
if last_exp and git("cat-file", "-e", f"{last_exp}^{{commit}}", check=False).returncode == 0:
    revs = [c for c in git("rev-list", "--reverse", f"{last_exp}..{head}", *pathspecs).stdout.splitlines() if c]
    prev_tree = projected_tree(last_exp)
elif continue_after and git("cat-file", "-e", f"{continue_after}^{{commit}}", check=False).returncode == 0:
    revs = [c for c in git("rev-list", "--reverse", f"{continue_after}..{head}", *pathspecs).stdout.splitlines() if c]
    prev_tree = projected_tree(continue_after)
else:
    revs = [head]
    prev_tree = None

effective = []
for c in revs:
    t = projected_tree(c)
    if t != prev_tree:
        effective.append((c, t))
        prev_tree = t

if mode == "dry-run":
    print(f"pending: {len(effective)}")
    for c, _ in effective[:20]:
        subj = git("log", "-1", "--format=%h %s", c).stdout.strip()
        print(f"  {subj}")
    sys.exit(0)

parent = None
if remote_head:
    git("fetch", "-q", remote, "refs/heads/main")
    parent = git("rev-parse", "FETCH_HEAD").stdout.strip()
    parent_tree = git("rev-parse", f"{parent}^{{tree}}").stdout.strip()
    if parent_tree == head_tree and not effective:
        print(json.dumps({"pushed": False, "sha": parent, "tree": head_tree, "hub": head}))
        sys.exit(0)

if parent is None:
    meta = git("log", "-1", "--format=%an%n%ae%n%aI", head).stdout.splitlines()
    an, ae, ad = meta[0], meta[1], meta[2]
    sha = git(
        "commit-tree", head_tree,
        env={"GIT_AUTHOR_NAME": an, "GIT_AUTHOR_EMAIL": ae, "GIT_AUTHOR_DATE": ad,
             "GIT_COMMITTER_NAME": an, "GIT_COMMITTER_EMAIL": ae, "GIT_COMMITTER_DATE": ad},
        input_text="feat(openfastmd): complement projection export from primary hub\n",
    ).stdout.strip()
elif last_exp is None:
    # First unified projection onto existing public history (e.g. c2b17490): emit one clean post-purge
    # commit so intermediate pre-purge legacy commits never enter public history; never force-push.
    meta = git("log", "-1", "--format=%an%n%ae%n%aI", head).stdout.splitlines()
    an, ae, ad = meta[0], meta[1], meta[2]
    sha = git(
        "commit-tree", head_tree, "-p", parent,
        env={"GIT_AUTHOR_NAME": an, "GIT_AUTHOR_EMAIL": ae, "GIT_AUTHOR_DATE": ad,
             "GIT_COMMITTER_NAME": an, "GIT_COMMITTER_EMAIL": ae, "GIT_COMMITTER_DATE": ad},
        input_text="feat(openfastmd): sync unified open-edition projection (Mallard 11.14.0 superset, monochrome B&W surface, multi-platform shells)\n",
    ).stdout.strip()
else:
    cur_parent = parent
    if not effective:
        sha = cur_parent
    else:
        for c, t in effective:
            if git("rev-parse", f"{cur_parent}^{{tree}}").stdout.strip() == t:
                continue
            meta = git("log", "-1", "--format=%an%n%ae%n%aI%n%B", c).stdout.split("\n", 3)
            an, ae, ad, msg = meta[0], meta[1], meta[2], meta[3]
            cur_parent = git(
                "commit-tree", t, "-p", cur_parent,
                env={"GIT_AUTHOR_NAME": an, "GIT_AUTHOR_EMAIL": ae, "GIT_AUTHOR_DATE": ad,
                     "GIT_COMMITTER_NAME": an, "GIT_COMMITTER_EMAIL": ae, "GIT_COMMITTER_DATE": ad},
                input_text=msg,
            ).stdout.strip()
        sha = cur_parent

git("push", "-q", remote, f"{sha}:refs/heads/main")

entry["last_exported_commit"] = head
entry["last_synced_sha"] = sha
entry["export_tree_hash"] = head_tree
with open(pins_path, "w", encoding="utf-8") as fh:
    json.dump(pins, fh, indent=2)
    fh.write("\n")

git("add", "--", "sync/upstream_pins.json")
if git("diff", "--cached", "--quiet", check=False).returncode != 0:
    commit_env = {}
    if not git("config", "user.name", check=False).stdout.strip():
        commit_env["GIT_AUTHOR_NAME"] = "FastMD Sync"
        commit_env["GIT_COMMITTER_NAME"] = "FastMD Sync"
    if not git("config", "user.email", check=False).stdout.strip():
        commit_env["GIT_AUTHOR_EMAIL"] = "sync@users.noreply.github.com"
        commit_env["GIT_COMMITTER_EMAIL"] = "sync@users.noreply.github.com"
    git("commit", "-q", "-m", f"sync(openfastmd): update upstream pin cursor to {sha[:12]} [private]", env=commit_env)

print(json.dumps({"pushed": True, "sha": sha, "tree": head_tree, "hub": head}))
PY
}

pull_community() {
  local pr=""
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --pr) pr="${2:?--pr requires a PR number}"; shift 2 ;;
      *) die "unknown option for pull-community: $1" ;;
    esac
  done
  [[ "$pr" =~ ^[0-9]+$ ]] || die "--pr must be a positive integer"

  local tmp wt branch orig_head
  tmp=$(mktemp -d)
  wt="$tmp/worktree"
  branch="sync/community-openfastmd-${pr}"
  orig_head=$(git -C "$ROOT" rev-parse HEAD)

  cleanup_pull() {
    git -C "$ROOT" worktree remove --force "$wt" >/dev/null 2>&1 || true
    git -C "$ROOT" branch -D "$branch" >/dev/null 2>&1 || true
    rm -rf "$tmp"
  }
  trap cleanup_pull EXIT

  log "fetching PR #$pr from $REMOTE"
  git -C "$ROOT" fetch -q "$REMOTE" "refs/pull/${pr}/head" || die "failed to fetch refs/pull/${pr}/head"
  local pr_head base_sha
  pr_head=$(git -C "$ROOT" rev-parse FETCH_HEAD)

  if git -C "$ROOT" fetch -q "$REMOTE" "refs/heads/main" 2>/dev/null; then
    base_sha=$(git -C "$ROOT" merge-base FETCH_HEAD "$pr_head")
  else
    base_sha=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["repos"]["weiyangzen/openfastmd"].get("last_synced_sha") or "")' "$PINS")
  fi
  [[ -n "$base_sha" ]] || die "cannot determine base commit for PR #$pr"

  # Strictly reject any patch touching excluded roots or escaping repo root
  python3 - "$ROOT" "$PROJ" "$base_sha" "$pr_head" "$pr" <<'PY'
import json, subprocess, sys
root, proj_path, base_sha, pr_head, pr = sys.argv[1:]
excludes = [e.rstrip("/") for e in json.load(open(proj_path, encoding="utf-8")).get("exclude", [])]
touched = subprocess.check_output(
    ["git", "-C", root, "diff", "--name-only", f"{base_sha}..{pr_head}"],
    text=True,
).splitlines()
if not touched:
    raise SystemExit(f"PR #{pr} has no file changes")
for rel in touched:
    if not rel:
        continue
    if rel.startswith("/") or ".." in rel.split("/"):
        raise SystemExit(f"REFUSED path traversal in PR #{pr}: {rel}")
    for ex in excludes:
        if rel == ex or rel.startswith(ex + "/"):
            raise SystemExit(f"REFUSED excluded path in PR #{pr}: {rel} (matches {ex})")
PY

  git -C "$ROOT" format-patch --stdout "${base_sha}..${pr_head}" >"$tmp/pr.patch"
  "$ROOT/tools/fm_gates/guards/head_leak_scan" "$tmp" --all
  "$ROOT/tools/fm_gates/guards/closed_symbol_scan" "$tmp"

  log "applying PR #$pr into isolated branch $branch"
  git -C "$ROOT" branch -D "$branch" >/dev/null 2>&1 || true
  git -C "$ROOT" worktree add -q -b "$branch" "$wt" "$orig_head"
  git -C "$wt" -c user.name="${GIT_COMMITTER_NAME:-FastMD Sync}" -c user.email="${GIT_COMMITTER_EMAIL:-sync@users.noreply.github.com}" am -q "$tmp/pr.patch" || die "git am failed on PR #$pr"

  log "running dual-edition regression inside imported worktree"
  if [[ -n "$REGRESSION_CMD" ]]; then
    (cd "$wt" && bash -c "$REGRESSION_CMD") || die "regression command failed for PR #$pr"
  else
    (
      cd "$wt"
      ln -sfn "$ROOT/node_modules" node_modules
      npm test --workspace packages/edition-wiring
      npm --prefix closed test --workspace edition
      rm -f node_modules
    )
  fi

  local new_tip
  new_tip=$(git -C "$wt" rev-parse HEAD)
  git -C "$ROOT" worktree remove --force "$wt" >/dev/null 2>&1 || true
  git -C "$ROOT" merge -q --ff-only "$new_tip"
  git -C "$ROOT" branch -D "$branch" >/dev/null 2>&1 || true

  python3 - "$PINS" "$REPO_KEY" "$pr" <<'PY'
import json, sys
p, k, pr = sys.argv[1], sys.argv[2], int(sys.argv[3])
d = json.load(open(p, encoding="utf-8"))
d.setdefault("repos", {}).setdefault(k, {})["last_imported_pr"] = pr
with open(p, "w", encoding="utf-8") as fh:
    json.dump(d, fh, indent=2)
    fh.write("\n")
PY
  git -C "$ROOT" add -- sync/upstream_pins.json
  if ! git -C "$ROOT" diff --cached --quiet; then
    git -C "$ROOT" -c user.name="${GIT_COMMITTER_NAME:-FastMD Sync}" -c user.email="${GIT_COMMITTER_EMAIL:-sync@users.noreply.github.com}" commit -q -m "sync(openfastmd): record imported community PR #${pr} [private]"
  fi
  trap - EXIT
  rm -rf "$tmp"
  log "pull-community PR #$pr imported cleanly"
}

cmd="${1:-}"
[[ -n "$cmd" ]] || usage
shift
case "$cmd" in
  export-check)
    export_check
    ;;
  push)
    if [[ "${1:-}" == "--dry-run" ]]; then
      compute_pending_and_push dry-run
    elif [[ $# -eq 0 ]]; then
      [[ "$CONFIRM" == "yes" ]] || die "owner confirmation required: set FASTMD_SYNC_CONFIRM=yes to push to $REMOTE"
      compute_pending_and_push push
    else
      usage
    fi
    ;;
  pull-community)
    pull_community "$@"
    ;;
  -h|--help)
    usage 0
    ;;
  *)
    usage
    ;;
esac
