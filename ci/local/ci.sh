#!/usr/bin/env bash
# Local CI driver for the logical runner `ci-linux-x64` (canon/build_matrix.md section 4).
#
#   ci.sh probe                 runner capabilities as JSON (also written to build/ci/probe.json)
#   ci.sh submit <rev>          git bundle of <rev> + SHA-256 -> <root>/candidates/<id>/, verified remotely,
#                               clean clone into <root>/runs/<id>/; prints <id> as the last stdout line
#   ci.sh run <id> <command...> run one merged batch in <root>/runs/<id>/; writes build/ci/<id>/result.json
#                               and build/ci/<id>/run.log (remote home shown as ~); exits with the batch's exit code
#   ci.sh fetch <id> [path...]  copy paths of the run checkout (default build/matrix) to build/ci/<id>/tree/
#   ci.sh clean <id>            remove the candidate and run directories remotely and the local bundle
#
# Connection details come only from the environment, never from a committed file:
#   FM_CI_HOST, FM_CI_USER    runner address and account (used by the default ssh/scp transport)
#   FM_CI_SSH                 optional command override, called as `$FM_CI_SSH '<remote command string>'`
#   FM_CI_SCP                 optional command override, called as `$FM_CI_SCP <src> <dst>`; the remote side
#                             is written `REMOTE:<path>` (relative paths are relative to the remote home)
#   FM_CI_ROOT                remote protocol root relative to the remote home (default local-ci/fastmd)
# The default transport is `ssh -o BatchMode=yes user@host` and `scp`, building `user@host:` itself.
set -euo pipefail

REPO_ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
CI_ROOT=${FM_CI_ROOT:-local-ci/fastmd}
RUNNER=ci-linux-x64
LOCAL=$REPO_ROOT/build/ci

die() { echo "ci.sh: $*" >&2; exit 2; }
log() { echo "ci.sh: $*" >&2; }

need_transport() {
  if [[ -n ${FM_CI_SSH:-} && -n ${FM_CI_SCP:-} ]]; then return; fi
  [[ -n ${FM_CI_HOST:-} && -n ${FM_CI_USER:-} ]] ||
    die "runner $RUNNER is not configured: export FM_CI_HOST and FM_CI_USER (or FM_CI_SSH and FM_CI_SCP); see .envrc.example"
}

# remote '<command string>'   run a command string on the runner (bash, non-interactive). The exit status
# travels in a sentinel line, so wrappers that do not propagate ssh's exit code still report failures.
remote() {
  local script="[ -f ~/.cargo/env ] && . ~/.cargo/env; set -euo pipefail; $1" wire out rc
  wire="bash -c $(printf '%q' "$script"); echo __FM_RC=\$?"
  if [[ -n ${FM_CI_SSH:-} ]]; then
    # shellcheck disable=SC2086 # FM_CI_SSH may carry its own arguments
    out=$($FM_CI_SSH "$wire" </dev/null) || true
  else
    out=$(ssh -o BatchMode=yes "$FM_CI_USER@$FM_CI_HOST" "$wire" </dev/null) || true
  fi
  out=${out//$'\r'/}
  if [[ $out != *__FM_RC=* ]]; then printf '%s\n' "$out" >&2; log "transport failure (no exit status from $RUNNER)"; return 255; fi
  rc=${out##*__FM_RC=}; rc=${rc%%[!0-9]*}
  out=${out%__FM_RC=*}
  [[ -z $out ]] || printf '%s' "$out"
  return "${rc:-255}"
}

# copy <src> <dst>   either side may be REMOTE:<path>. Downloads are checked locally; uploads are checked
# by the caller on the runner (hash), because copy wrappers need not report failures.
copy() {
  [[ $2 == REMOTE:* ]] || rm -f "$2"
  if [[ -n ${FM_CI_SCP:-} ]]; then
    # shellcheck disable=SC2086
    $FM_CI_SCP "$1" "$2" </dev/null >/dev/null || true
  else
    scp -q -o BatchMode=yes "${1/#REMOTE:/$FM_CI_USER@$FM_CI_HOST:}" "${2/#REMOTE:/$FM_CI_USER@$FM_CI_HOST:}" || true
  fi
  [[ $2 == REMOTE:* || -e $2 ]] || { log "download of ${1#REMOTE:} from $RUNNER failed"; return 1; }
}

valid_id() { [[ $1 =~ ^[A-Za-z0-9][A-Za-z0-9._-]{5,80}$ ]] || die "invalid candidate id '$1'"; }
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$1" | cut -d' ' -f1; else shasum -a 256 "$1" | cut -d' ' -f1; fi; }
now() { date -u +%Y-%m-%dT%H:%M:%SZ; }

cmd_probe() {
  need_transport
  local raw
  raw=$(remote '
    kv() { printf "%s=%s\n" "$1" "$2"; }
    ver() { command -v "$1" >/dev/null 2>&1 && "$@" 2>/dev/null | head -n 1 || true; }
    . /etc/os-release 2>/dev/null || true
    kv arch "$(uname -m)"; kv kernel "$(uname -sr)"; kv os "${PRETTY_NAME:-$(uname -s)}"
    kv os_id "${ID:-}"; kv os_version "${VERSION_ID:-}"; kv cores "$(nproc 2>/dev/null || echo 0)"
    kv mem_kb "$(awk "/MemTotal/ {print \$2}" /proc/meminfo 2>/dev/null || echo 0)"
    kv docker "$(docker info >/dev/null 2>&1 && echo yes || { command -v docker >/dev/null && echo no-access || echo no; })"
    kv kvm "$([ -r /dev/kvm ] && [ -w /dev/kvm ] && echo yes || { [ -e /dev/kvm ] && echo no-access || echo no; })"
    kv cargo "$(ver cargo --version)"; kv rustc "$(ver rustc --version)"; kv node "$(ver node --version)"
    kv npm "$(ver npm --version)"; kv git "$(ver git --version)"; kv python3 "$(ver python3 --version)"
    kv xwin "$(command -v cargo-xwin >/dev/null && echo yes || echo no)"
    kv nsis "$(command -v makensis >/dev/null && echo yes || echo no)"
    kv nautilus "$(ver nautilus --version)"
    kv dpkg_deb "$(command -v dpkg-deb >/dev/null && echo yes || echo no)"
    kv wayland_session "$(find /usr/share/wayland-sessions -maxdepth 1 -type f \( -name "*ubuntu*" -o -name "*gnome*" \) 2>/dev/null | grep -q . && echo yes || echo no)"
    kv x11_session "$(find /usr/share/xsessions -maxdepth 1 -type f \( -name "*ubuntu*" -o -name "*gnome*" \) 2>/dev/null | grep -q . && echo yes || echo no)"
  ')
  mkdir -p "$LOCAL"
  printf '%s\n' "$raw" | python3 -c '
import json, sys
kv = dict(l.split("=", 1) for l in sys.stdin.read().splitlines() if "=" in l)
out = {"runner": sys.argv[1], "arch": kv.get("arch"), "os": kv.get("os"), "os_id": kv.get("os_id"),
       "os_version": kv.get("os_version"), "kernel": kv.get("kernel"), "cores": int(kv.get("cores") or 0),
       "mem_gb": round(int(kv.get("mem_kb") or 0) / 1048576, 1), "docker": kv.get("docker") == "yes",
       "docker_detail": kv.get("docker"), "kvm": kv.get("kvm") == "yes", "kvm_detail": kv.get("kvm"),
       "cargo": kv.get("cargo") or None, "rustc": kv.get("rustc") or None, "node": kv.get("node") or None,
       "npm": kv.get("npm") or None, "git": kv.get("git") or None, "python3": kv.get("python3") or None,
       "cargo_xwin": kv.get("xwin") == "yes", "makensis": kv.get("nsis") == "yes",
       "nautilus": kv.get("nautilus") or None, "dpkg_deb": kv.get("dpkg_deb") == "yes",
       "gnome_wayland_session": kv.get("wayland_session") == "yes",
       "gnome_x11_session": kv.get("x11_session") == "yes",
       "windows_x64_verify": "native (win-host-x64), canon/build_matrix.md section 3"}
print(json.dumps(out, indent=2))
' "$RUNNER" | tee "$LOCAL/probe.json"
}

cmd_submit() {
  local rev=${1:?usage: ci.sh submit <rev>} sha id dir tmp
  need_transport
  sha=$(git -C "$REPO_ROOT" rev-parse --verify "$rev^{commit}") || die "unknown revision $rev"
  id="$(date -u +%Y%m%d-%H%M%S)-${sha:0:12}"
  dir=$LOCAL/$id
  mkdir -p "$dir"
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' RETURN
  # Bundle through a scratch bare repository so no ref is ever written into the developer's repository.
  git init -q --bare --template= "$tmp/scratch.git"
  git -C "$REPO_ROOT" push -q "$tmp/scratch.git" "$sha:refs/heads/candidate"
  git -C "$tmp/scratch.git" bundle create -q "$dir/candidate.bundle" refs/heads/candidate
  local digest; digest=$(sha256 "$dir/candidate.bundle")
  printf '%s  candidate.bundle\n' "$digest" >"$dir/candidate.bundle.sha256"
  python3 -c 'import json,sys; json.dump({"id":sys.argv[1],"rev":sys.argv[2],"commit":sys.argv[3],"bundle_sha256":sys.argv[4],
    "runner":sys.argv[5],"submitted":sys.argv[6]}, open(sys.argv[7],"w"), indent=2)' \
    "$id" "$rev" "$sha" "$digest" "$RUNNER" "$(now)" "$dir/candidate.json"
  log "candidate $id: $(du -h "$dir/candidate.bundle" | cut -f1) bundle of $sha (sha256 $digest)"
  remote "mkdir -p ~/$CI_ROOT/candidates/$id ~/$CI_ROOT/runs"
  copy "$dir/candidate.bundle" "REMOTE:$CI_ROOT/candidates/$id/candidate.bundle"
  copy "$dir/candidate.bundle.sha256" "REMOTE:$CI_ROOT/candidates/$id/candidate.bundle.sha256"
  remote "cd ~/$CI_ROOT/candidates/$id && sha256sum -c --quiet candidate.bundle.sha256 && git bundle list-heads candidate.bundle | grep -q \" refs/heads/candidate\$\" \
    && rm -rf ~/$CI_ROOT/runs/$id && git clone -q --branch candidate candidate.bundle ~/$CI_ROOT/runs/$id \
    && test \"\$(git -C ~/$CI_ROOT/runs/$id rev-parse HEAD)\" = $sha && test -z \"\$(git -C ~/$CI_ROOT/runs/$id status --porcelain)\"" ||
    die "remote verification of candidate $id failed (hash, bundle or clean clone)"
  log "candidate $id verified remotely and cloned clean into $CI_ROOT/runs/$id"
  echo "$id"
}

cmd_run() {
  local id=${1:?usage: ci.sh run <id> <command...>}; shift
  [[ $# -gt 0 ]] || die "usage: ci.sh run <id> <command...>"
  valid_id "$id"
  need_transport
  local batch started rc=0 dir=$LOCAL/$id
  if [[ $# -eq 1 ]]; then batch=$1; else batch=$(printf '%q ' "$@"); fi
  mkdir -p "$dir"
  started=$(now)
  log "run $id on $RUNNER: $batch"
  remote "cd ~/$CI_ROOT/runs/$id && export FM_RUNNER=$RUNNER CI=1 && rc=0 && { bash -c $(printf '%q' "$batch") </dev/null; } >../$id.log 2>&1 \
    || rc=\$?; echo \$rc >../$id.exit; sed -i \"s#\$HOME#~#g\" ../$id.log" || die "transport failure while running batch $id (is the candidate submitted?)"
  copy "REMOTE:$CI_ROOT/runs/$id.log" "$dir/run.log"
  copy "REMOTE:$CI_ROOT/runs/$id.exit" "$dir/run.exit"
  rc=$(tr -dc '0-9' <"$dir/run.exit"); rc=${rc:-255}
  python3 - "$dir" "$id" "$RUNNER" "$batch" "$rc" "$started" "$(now)" <<'PY'
import hashlib, json, os, sys
d, cid, runner, batch, rc, started, finished = sys.argv[1:]
cand = os.path.join(d, "candidate.json")
meta = json.load(open(cand)) if os.path.exists(cand) else {}
log = open(os.path.join(d, "run.log"), "rb").read()
res = {"id": cid, "runner": runner, "commit": meta.get("commit"), "bundle_sha256": meta.get("bundle_sha256"),
       "command": batch, "exit": int(rc), "status": "pass" if rc == "0" else "fail", "started": started, "finished": finished,
       "log": os.path.relpath(os.path.join(d, "run.log"), os.path.join(d, "..", "..", "..")),
       "log_sha256": hashlib.sha256(log).hexdigest(), "log_tail": log.decode("utf-8", "replace").splitlines()[-15:]}
json.dump(res, open(os.path.join(d, "result.json"), "w"), indent=2)
PY
  tail -n 15 "$dir/run.log" >&2
  log "result: build/ci/$id/result.json (exit $rc)"
  return "$rc"
}

cmd_fetch() {
  local id=${1:?usage: ci.sh fetch <id> [path...]}; shift
  valid_id "$id"
  need_transport
  local paths=("$@") q="" p
  [[ ${#paths[@]} -gt 0 ]] || paths=(build/matrix)
  for p in "${paths[@]}"; do
    [[ $p != /* && $p != *..* ]] || die "fetch paths must be relative to the run checkout: $p"
    q+=" $(printf '%q' "$p")"
  done
  remote "cd ~/$CI_ROOT/runs/$id && tar -czf ../$id.fetch.tgz --ignore-failed-read$q 2>/dev/null || test -s ../$id.fetch.tgz"
  mkdir -p "$LOCAL/$id/tree"
  copy "REMOTE:$CI_ROOT/runs/$id.fetch.tgz" "$LOCAL/$id/fetch.tgz"
  tar -xzf "$LOCAL/$id/fetch.tgz" -C "$LOCAL/$id/tree"
  rm -f "$LOCAL/$id/fetch.tgz"
  log "fetched${q} into build/ci/$id/tree/"
}

cmd_clean() {
  local id=${1:?usage: ci.sh clean <id>}
  valid_id "$id"
  need_transport
  remote "rm -rf ~/$CI_ROOT/candidates/$id ~/$CI_ROOT/runs/$id ~/$CI_ROOT/runs/$id.log ~/$CI_ROOT/runs/$id.exit ~/$CI_ROOT/runs/$id.fetch.tgz"
  rm -f "$LOCAL/$id/candidate.bundle"
  log "cleaned $id on $RUNNER (local result kept in build/ci/$id/)"
}

case ${1:-} in
  probe) shift; cmd_probe "$@" ;;
  submit) shift; cmd_submit "$@" ;;
  run) shift; cmd_run "$@" ;;
  fetch) shift; cmd_fetch "$@" ;;
  clean) shift; cmd_clean "$@" ;;
  *) sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'; [[ ${1:-} == -h || ${1:-} == --help ]] && exit 0; exit 2 ;;
esac
