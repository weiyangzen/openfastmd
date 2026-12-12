// J-04 slice of FM-MT-02: matrix dialect (sparse + dense), validation positions, cell <-> source linkage and editCell write-back.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod } from '../../lib/need.ts';

const mats = () => mod('mallard/dialects/topology/src/matrices', 'FM-MT-02');
const SPARSE = 'matrix dsm\n  order: topological\n  axes: [spec, core, topology, studio]\n  sparse:\n    (spec, core) = 1 "schema"\n    (core, topology) = 1 "ir"\n    (core, studio) = 1 "port"\n    (studio, core) = 0.5 "feedback?"';
const DENSE = 'matrix transition\n  axes: [P, C, R]\n  rowStochastic: true\n  dense:\n    |   | P   | C   | R   |\n    | P | 0.2 | 0.8 | 0.2 |\n    | C | 0.1 | 0.2 | 0.7 |\n    | R | 0.15 | 0.55 | 0.3 |';
const splice = (s: string, p: any) => { const l = s.split('\n'); l.splice(p.startLine - 1, p.endLine - p.startLine, ...p.lines); return l.join('\n'); };
const val = (ir: any, r: string, c: string) => ir.values[ir.rows.indexOf(r)][ir.cols.indexOf(c)];
const errs = (r: any) => r.diagnostics.filter((d: any) => d.severity === 'error');

test('J-04 (2) dense transition with row sum 1.20 -> E_ROW_STOCHASTIC on the offending row line', async () => {
  const bad = errs((await mats()).parse(DENSE));
  assert.ok(bad.some((d: any) => d.code === 'E_ROW_STOCHASTIC' && d.line === 6 && d.column >= 1), JSON.stringify(bad));
});

test('J-04 sparse DSM parses to a MatrixIR and round-trips byte-idempotently', async () => {
  const m = await mats();
  const r = m.parse(SPARSE);
  assert.deepEqual(errs(r), []);
  assert.deepEqual([r.ir.rows, val(r.ir, 'studio', 'core'), val(r.ir, 'spec', 'topology')], [['spec', 'core', 'topology', 'studio'], 0.5, 0]);
  const s1 = m.serialize(r.ir);
  assert.equal(m.serialize(m.parse(s1).ir), s1);
});

test('J-04 (3) selectCell linkage: every non-zero cell maps to one entry and the exact source line', async () => {
  const { cells } = (await mats()).matrixLinkage(SPARSE);
  const cell = (r: string, c: string) => cells.find((x: any) => x.rowId === r && x.colId === c);
  for (const [r, c, line] of [['spec', 'core', 5], ['core', 'topology', 6], ['core', 'studio', 7], ['studio', 'core', 8]]) {
    assert.equal(cell(r as string, c as string)?.edgeIds.length, 1, `${r},${c}`);
    assert.equal(cell(r as string, c as string).spans[0].start.line, line, `${r},${c}`);
  }
});

test('J-04 (3) editCell returns a SourcePatch whose write-back re-parses to exactly the edited cell', async () => {
  const m = await mats();
  const edit = (src: string, r: string, c: string, w: number) => { const out = splice(src, m.matrixLinkage(src).editCell(r, c, w)); return { out, ir: m.parse(out).ir }; };
  const a = edit(SPARSE, 'core', 'studio', 2);
  assert.equal(val(a.ir, 'core', 'studio'), 2);
  assert.deepEqual(a.out.split('\n').filter((l) => !l.includes('(core, studio)')), SPARSE.split('\n').filter((l) => !l.includes('(core, studio)')));
  const b = edit(SPARSE, 'topology', 'studio', 1);
  assert.deepEqual([val(b.ir, 'topology', 'studio'), val(b.ir, 'core', 'topology')], [1, 1]);
  const fixed = edit(DENSE, 'P', 'C', 0.6);
  assert.deepEqual([val(fixed.ir, 'P', 'C'), errs(m.parse(fixed.out)).length], [0.6, 0]);
});
