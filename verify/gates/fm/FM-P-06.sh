#!/usr/bin/env bash
# FM-P-06 acceptance gate: Markdown fence extraction, single-.md block-header write-back and save fingerprint contract.
# Written by FM-M-02 (not by the item author). Contract: tools/fm_gates/item_contracts.md. Exit 0 = accepted.
set -euo pipefail
source "$(cd "$(dirname "$0")/../../.." && pwd)/tools/fm_gates/lib/gate_common.sh"
L=packages/platform/fastmd-diagram-port/src/linkage
node_tests "$L"
check "extractDiagramFences returns exactly the mermaid + mallard fences" node --input-type=module <<'JS'
const m = await import('./packages/platform/fastmd-diagram-port/src/linkage/index.ts');
const f = '`'.repeat(3);
const md = ['# Doc', '', f + 'mermaid', 'graph TD', '  A-->B', f, '', 'prose', '', f + 'mallard', 'tree', '  root', f, '', f + 'js', 'x()', f, ''].join('\n');
const got = m.extractDiagramFences(md);
if (!Array.isArray(got) || got.length !== 2) throw new Error('expected 2 diagram fences, got ' + JSON.stringify(got).slice(0, 300));
if (typeof m.applyDiagramSourcePatch !== 'function') throw new Error('missing export applyDiagramSourcePatch');
JS
guard closed_symbol_scan "$L"
std_guards FM-P-06 "$L"
slice FM-P-06
gate_end FM-P-06
