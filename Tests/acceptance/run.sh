#!/usr/bin/env bash
# FM-M-09 acceptance runner for the journeys J-01..J-16 and their item slices.
#   bash Tests/acceptance/run.sh --list | --slice <ITEM-ID> | --journey <J-xx> | --all
# Exit 0 only when every selected test ran and passed; unknown ids, empty selections, skipped/todo/cancelled
# tests and a malformed registry are failures. Registry: Tests/acceptance/slices.json (see API_CONTRACT.md).
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd)
exec python3 "$here/runner/run.py" "$@"
