#!/usr/bin/env bash
# FM-M-05 acceptance gate: three-repo bidirectional sync control plane.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
need_file Scripts/sync_open_mallard.sh Scripts/sync_openfastmd.sh Docs/refactor/THREE_REPO_SYNC_RUNBOOK.md
check "sync_open_mallard.sh export-check" bash Scripts/sync_open_mallard.sh export-check
check "sync_openfastmd.sh export-check" bash Scripts/sync_openfastmd.sh export-check
check "commit domains and messages since the archive tag (commit_domain_guard)" "$G/commit_domain_guard" .
journey J-12
evidence FM-M-05
std_guards FM-M-05 Scripts/sync_open_mallard.sh Scripts/sync_openfastmd.sh sync Docs/refactor/THREE_REPO_SYNC_RUNBOOK.md
gate_end FM-M-05
