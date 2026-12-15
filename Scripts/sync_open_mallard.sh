#!/usr/bin/env bash
# Bidirectional git-subtree sync between the hub's mallard/ root and weiyangzen/mallard (MIT).
# Subcommands:
#   Scripts/sync_open_mallard.sh export-check
#   Scripts/sync_open_mallard.sh push [--dry-run]
#   Scripts/sync_open_mallard.sh pull-community --pr <N>
set -euo pipefail

ROOT=$(git rev-parse --show-toplevel)
PINS="$ROOT/sync/upstream_pins.json"
REPO_KEY="weiyangzen/mallard"
PREFIX="mallard"
REMOTE="${FASTMD_SYNC_MALLARD_REMOTE:-git@github.com:weiyangzen/mallard.git}"
CONFIRM="${FASTMD_SYNC_CONFIRM:-}"
REGRESSION_CMD="${FASTMD_SYNC_REGRESSION_CMD:-}"

die() { printf 'sync_open_mallard: %s\n' "$*" >&2; exit 1; }
log() { printf '==> [mallard-sync] %s\n' "$*"; }

usage() {
  sed -n '2,6p' "$0" | sed 's/^# \{0,1\}//'
  exit "${1:-2}"
}

export_check() {
  local tmp exp svg_dir
  tmp=$(mktemp -d)
  exp="$tmp/mallard"
  svg_dir="$tmp/svg"
  trap 'rm -rf "$tmp"' RETURN
  mkdir -p "$exp" "$svg_dir"

  log "exporting $PREFIX/ tree for standalone verification"
  python3 - "$ROOT" "$PREFIX" "$exp" <<'PY'
import os, shutil, subprocess, sys
root, prefix, dst = sys.argv[1], sys.argv[2], sys.argv[3]
files = subprocess.check_output(
    ["git", "-C", root, "ls-files", "-co", "--exclude-standard", "--", prefix],
    text=True,
).splitlines()
for rel in files:
    src = os.path.join(root, rel)
    if not os.path.isfile(src):
        continue
    sub = rel[len(prefix) + 1:]
    if sub.startswith("node_modules/") or "/node_modules/" in sub:
        continue
    out = os.path.join(dst, sub)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    shutil.copy2(src, out)
PY

  [[ -f "$exp/LICENSE" ]] || die "missing LICENSE in exported mallard tree"
  grep -qi "MIT License" "$exp/LICENSE" || die "exported mallard LICENSE is not MIT"
  [[ -f "$exp/package.json" && -f "$exp/meta/package.json" && -f "$exp/README.md" ]] || die "missing core mallard manifests"

  log "running leak, symbol, and monochrome token guards"
  "$ROOT/tools/fm_gates/guards/head_leak_scan" "$exp" --all
  "$ROOT/tools/fm_gates/guards/closed_symbol_scan" "$exp"
  "$ROOT/tools/fm_gates/guards/artifact_chroma" --tokens "$exp"

  log "clean offline install and full workspace test inside exported mallard"
  (
    cd "$exp"
    export PATH="$HOME/.nvm/versions/node/v24.14.0/bin:$PATH"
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
      npm install --offline --no-audit --no-fund --ignore-scripts --omit=peer >/dev/null
    fi
    for ws in packages/spec packages/core packages/scene packages/canvas-contract packages/envelope packages/render-bw dialects/mermaid-compat dialects/topology dialects/math meta; do
      npm test --workspace "$ws" >/dev/null
    done
    sample=$(python3 -c 'import json; m=json.load(open("conformance/manifest.json")); print("conformance/" + m["topology"]["dag"]["valid"][0])')
    node --experimental-strip-types meta/src/cli.ts svg "$sample" >"$svg_dir/dag.svg"
    grep -q "<svg" "$svg_dir/dag.svg" || die "CLI svg produced no <svg>"
    ! grep -qi "<script" "$svg_dir/dag.svg" || die "CLI svg contains <script>"
    for math_sample in conformance/math/*.mmd; do
      base=$(basename "$math_sample" .mmd)
      node --experimental-strip-types meta/src/cli.ts svg "$math_sample" >"$svg_dir/math-${base}.svg"
      grep -q "<svg" "$svg_dir/math-${base}.svg" || die "CLI svg produced no <svg> for $math_sample"
      ! grep -qi "<script" "$svg_dir/math-${base}.svg" || die "CLI svg contains <script> for $math_sample"
    done
  )
  "$ROOT/tools/fm_gates/guards/artifact_chroma" "$svg_dir"
  log "export-check PASS"
}

compute_pending_and_split() {
  python3 - "$ROOT" "$PINS" "$REPO_KEY" "$PREFIX" "$REMOTE" "$1" <<'PY'
import json, os, subprocess, sys

root, pins_path, repo_key, prefix, remote, mode = sys.argv[1:]

def git(*args, check=True, env=None, input_text=None):
    merged_env = dict(os.environ)
    if env:
        merged_env.update(env)
    return subprocess.run(
        ["git", "-C", root, *args],
        text=True,
        input=input_text,
        capture_output=True,
        check=check,
        env=merged_env,
    )

pins = json.load(open(pins_path, encoding="utf-8"))
entry = pins.setdefault("repos", {}).setdefault(repo_key, {})
last_exp = entry.get("last_exported_commit")
last_sha = entry.get("last_synced_sha")

head = git("rev-parse", "HEAD").stdout.strip()
head_tree = git("rev-parse", f"{head}:{prefix}").stdout.strip()

# Check if remote main exists
remote_head = None
ls_r = git("ls-remote", "--heads", remote, "refs/heads/main", check=False)
if ls_r.returncode == 0 and ls_r.stdout.strip():
    remote_head = ls_r.stdout.strip().split()[0]

if last_exp and git("cat-file", "-e", f"{last_exp}^{{commit}}", check=False).returncode == 0:
    rev_range = f"{last_exp}..{head}"
    revs = [c for c in git("rev-list", "--reverse", rev_range, "--", prefix).stdout.splitlines() if c]
else:
    revs = [c for c in git("rev-list", "--reverse", head, "--", prefix).stdout.splitlines() if c]

# Filter to commits that actually change the mallard subtree hash
prev_tree = None
if last_exp and git("rev-parse", "--verify", "--quiet", f"{last_exp}:{prefix}", check=False).returncode == 0:
    prev_tree = git("rev-parse", f"{last_exp}:{prefix}").stdout.strip()

effective = []
for c in revs:
    r = git("rev-parse", "--verify", "--quiet", f"{c}:{prefix}", check=False)
    if r.returncode != 0:
        continue
    t = r.stdout.strip()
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

if not effective:
    # Nothing new in range, ensure tree matches remote
    if parent is None:
        msg = "chore(mallard): initial subtree export\n"
        sha = git(
            "commit-tree", head_tree,
            env={"GIT_AUTHOR_NAME": "FastMD Sync", "GIT_AUTHOR_EMAIL": "sync@users.noreply.github.com",
                 "GIT_COMMITTER_NAME": "FastMD Sync", "GIT_COMMITTER_EMAIL": "sync@users.noreply.github.com"},
            input_text=msg,
        ).stdout.strip()
    else:
        sha = parent
else:
    cur_parent = parent
    if cur_parent is None:
        # Initial clean export commit with full mallard/ tree (avoids replaying pre-baseline legacy commits)
        meta = git("log", "-1", "--format=%an%n%ae%n%aI%n%B", head).stdout.split("\n", 3)
        an, ae, ad = meta[0], meta[1], meta[2]
        msg = "feat(mallard): initial subtree export of open Mallard standard\n"
        cur_parent = git(
            "commit-tree", head_tree,
            env={"GIT_AUTHOR_NAME": an, "GIT_AUTHOR_EMAIL": ae, "GIT_AUTHOR_DATE": ad,
                 "GIT_COMMITTER_NAME": an, "GIT_COMMITTER_EMAIL": ae, "GIT_COMMITTER_DATE": ad},
            input_text=msg,
        ).stdout.strip()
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

# Collect mallard workspace package versions
pkg_versions = {}
for base in ("packages", "dialects", "meta"):
    bp = os.path.join(root, prefix, base)
    if base == "meta":
        pfile = os.path.join(bp, "package.json")
        if os.path.isfile(pfile):
            j = json.load(open(pfile, encoding="utf-8"))
            pkg_versions[j["name"]] = j.get("version", "0.0.0")
    elif os.path.isdir(bp):
        for name in sorted(os.listdir(bp)):
            pfile = os.path.join(bp, name, "package.json")
            if os.path.isfile(pfile):
                j = json.load(open(pfile, encoding="utf-8"))
                pkg_versions[j["name"]] = j.get("version", "0.0.0")

pins["mallard_packages"] = pkg_versions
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
    git("commit", "-q", "-m", f"sync(mallard): update upstream pin cursor to {sha[:12]} [private]", env=commit_env)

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
  branch="sync/community-mallard-${pr}"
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
    base_sha=$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["repos"]["weiyangzen/mallard"].get("last_synced_sha") or "")' "$PINS")
  fi
  [[ -n "$base_sha" ]] || die "cannot determine base commit for PR #$pr"

  # Boundary check on all touched paths
  local touched bad=0
  touched=$(git -C "$ROOT" diff --name-only "$base_sha..$pr_head")
  [[ -n "$touched" ]] || die "PR #$pr contains no file changes"
  while IFS= read -r p; do
    [[ -z "$p" ]] && continue
    if [[ "$p" == /* || "$p" == *".."* ]]; then
      printf 'REFUSED path escape in PR #%s: %s\n' "$pr" "$p" >&2
      bad=1
    fi
  done <<< "$touched"
  [[ $bad -eq 0 ]] || exit 1

  git -C "$ROOT" format-patch --stdout "${base_sha}..${pr_head}" >"$tmp/pr.patch"
  "$ROOT/tools/fm_gates/guards/head_leak_scan" "$tmp" --all
  "$ROOT/tools/fm_gates/guards/closed_symbol_scan" "$tmp"

  log "applying PR #$pr into isolated branch $branch under $PREFIX/"
  git -C "$ROOT" branch -D "$branch" >/dev/null 2>&1 || true
  git -C "$ROOT" worktree add -q -b "$branch" "$wt" "$orig_head"
  git -C "$wt" -c user.name="${GIT_COMMITTER_NAME:-FastMD Sync}" -c user.email="${GIT_COMMITTER_EMAIL:-sync@users.noreply.github.com}" am -q --directory="$PREFIX" "$tmp/pr.patch" || die "git am failed on PR #$pr"

  log "running dual-edition regression inside imported worktree"
  if [[ -n "$REGRESSION_CMD" ]]; then
    (cd "$wt" && bash -c "$REGRESSION_CMD") || die "regression command failed for PR #$pr"
  else
    (
      cd "$wt"
      ln -sfn "$ROOT/node_modules" node_modules
      npm test --workspace mallard/meta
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
    git -C "$ROOT" -c user.name="${GIT_COMMITTER_NAME:-FastMD Sync}" -c user.email="${GIT_COMMITTER_EMAIL:-sync@users.noreply.github.com}" commit -q -m "sync(mallard): record imported community PR #${pr} [private]"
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
      compute_pending_and_split dry-run
    elif [[ $# -eq 0 ]]; then
      [[ "$CONFIRM" == "yes" ]] || die "owner confirmation required: set FASTMD_SYNC_CONFIRM=yes to push to $REMOTE"
      compute_pending_and_split push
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
