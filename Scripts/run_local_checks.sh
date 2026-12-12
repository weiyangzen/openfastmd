#!/usr/bin/env bash
# Standard local suite: cargo test (workspace without the Tauri crate until FM-D-03), swift test of apps/macos,
# ui vitest, tools/fm_gates/selfcheck.sh and the acceptance registry (Tests/acceptance/run.sh --list).
# ios/ is not run until FM-B-01 removes its known-red evidence tests.
#
#   Scripts/run_local_checks.sh          run the suite on this machine
#   Scripts/run_local_checks.sh --ci     run the same batch (minus Swift) on ci-linux-x64 through ci/local/ci.sh;
#                                        only committed HEAD is submitted; the result lands in build/ci/<id>/result.json
set -euo pipefail
# shellcheck source=Scripts/build_matrix.sh
source "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/build_matrix.sh"

case ${1:-} in
  "") fm_local_suite ;;
  --ci)
    [[ -z $(git -C "$FM_ROOT" status --porcelain) ]] || echo "warning: uncommitted changes are not part of the CI candidate (HEAD only)" >&2
    id=$(bash "$FM_CI" submit HEAD | tail -n 1)
    rc=0
    bash "$FM_CI" run "$id" 'npm ci --prefix ui --no-audit --no-fund && source Scripts/build_matrix.sh && fm_local_suite linux' || rc=$?
    bash "$FM_CI" clean "$id" || true
    exit "$rc" ;;
  -h | --help) sed -n '2,8p' "$0" | sed 's/^# \{0,1\}//' ;;
  *) echo "usage: $0 [--ci]" >&2; exit 2 ;;
esac
