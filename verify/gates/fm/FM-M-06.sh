#!/usr/bin/env bash
# FM-M-06 acceptance gate: final closure: every gate and every journey green on one commit.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
all_gates FM-M-06
check "every journey J-01..J-16 (run.sh --all)" bash Tests/acceptance/run.sh --all
need_file README.md Docs/Architecture_Notes.md Docs/Support_Matrix.md Docs/Design_Essentials.md SECURITY.md Docs/refactor/UNIFIED_REFACTOR_CLOSURE.md
check "old repository name gone from open metadata" bash -c \
  '! git grep -nIE "weiyangzen/fastmd([^-[:alnum:]]|$)" -- README.md SECURITY.md Docs .github package.json "*.toml" "*.json" ":!Docs/refactor"'
guard head_leak_scan
guard closed_symbol_scan
check "commit domains and messages since the archive tag" "$G/commit_domain_guard" .
evidence FM-M-06
std_guards FM-M-06 README.md Docs/Architecture_Notes.md Docs/Support_Matrix.md Docs/Design_Essentials.md SECURITY.md .github
gate_end FM-M-06
