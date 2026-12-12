// J-14 full journey (FM-M-04): all 16 ship cells built with consistent identity; open cells colourless and closed-free;
// zero cell-specific source; hosts never import surface packages; every cell launched on the golden document.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, identity, shipCells, version } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';
import { checkEvidence } from '../../lib/evidence.ts';

test('J-14 full: 16 build/matrix/<cell>/cell.json agree with release/matrix.json, VERSION and identity.json', () => {
  const problems: string[] = [];
  for (const c of shipCells()) {
    const p = join(ROOT, 'build', 'matrix', c.id, 'cell.json');
    if (!existsSync(p)) { problems.push(`${c.id}: not built (Scripts/build_matrix.sh --all)`); continue; }
    const j = JSON.parse(readFileSync(p, 'utf8'));
    const want = { id: c.id, edition: c.edition, host: c.host, arch: c.arch, version: version(), identity: identity().editions[c.edition] };
    if (JSON.stringify(j) !== JSON.stringify(want)) problems.push(`${c.id}: cell.json ${JSON.stringify(j).slice(0, 200)}`);
  }
  assert.deepEqual(problems, []);
});

test('J-14 full: open cells chroma 0 and closed-free; no leaks in any cell; cell-specific source 0; dependency graph clean', () => {
  for (const c of shipCells()) {
    const d = join(ROOT, 'build', 'matrix', c.id);
    const gs = [guard('head_leak_scan', d, '--all'), ...(c.edition === 'open' ? [guard('artifact_chroma', d), guard('closed_symbol_scan', d)] : [])];
    for (const g of gs) assert.equal(g.status, 0, `${c.id}: ${g.out}`);
  }
  for (const name of ['cell_specific_source_scan', 'dep_graph_guard']) { const g = guard(name, ROOT); assert.equal(g.status, 0, `${name}: ${g.out}`); }
});

test('J-14 full: every ship cell was launched on the golden document (T2 launch evidence)', () => { checkEvidence('FM-M-04', ['launch_cells']); });
