// J-04 slice of FM-P-03: linkage events (cell <-> edges <-> source spans), header reducer, comment-keeping patch merge.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canvas } from '../../lib/need.ts';

const span = (line: number) => ({ start: { line, column: 3, offset: 0 }, end: { line, column: 20, offset: 0 } });

test('J-04 (3) selectCell resolves to the exact edge ids and source spans; edges map back to their cell', async () => {
  const { createLinkageMap } = await canvas();
  const map = createLinkageMap([{ rowId: 'core', colId: 'topology', edgeIds: ['e3'], spans: [span(7)] },
    { rowId: 'core', colId: 'studio', edgeIds: ['e4', 'e9'], spans: [span(8), span(12)] }]);
  assert.deepEqual(map.select('core', 'studio'), [{ type: 'highlightEdges', edgeIds: ['e4', 'e9'] }, { type: 'highlightSourceSpans', spans: [span(8), span(12)] }]);
  assert.deepEqual(map.cellOfEdge('e9'), { rowId: 'core', colId: 'studio' });
  assert.equal(map.cellOfEdge('nope'), null);
});

test('J-04 header reducer: reorderAxis/moveNode/setCollapsed/setStyle update mallard:, body ops are refused, input untouched', async () => {
  const { applyCanvasOperation } = await canvas();
  const meta = Object.freeze({ view: 'split', canvas: Object.freeze({ nodes: Object.freeze({ a: [1, 2] }) }) });
  let m = applyCanvasOperation(meta, { op: 'reorderAxis', order: ['c', 'a', 'b'] });
  m = applyCanvasOperation(m, { op: 'moveNode', nodeId: 'b', x: 5, y: 6 });
  m = applyCanvasOperation(m, { op: 'setCollapsed', nodeId: 'z', collapsed: true });
  m = applyCanvasOperation(m, { op: 'setCollapsed', nodeId: 'k', collapsed: true });
  m = applyCanvasOperation(m, { op: 'setStyle', preset: 'slot:neutral-wireframe' });
  assert.deepEqual(m, { view: 'split', style: { preset: 'slot:neutral-wireframe' }, canvas: { nodes: { a: [1, 2], b: [5, 6] }, matrixOrder: ['c', 'a', 'b'], collapsed: ['k', 'z'] } });
  assert.deepEqual(applyCanvasOperation(m, { op: 'setCollapsed', nodeId: 'z', collapsed: false }).canvas.collapsed, ['k']);
  for (const op of [{ op: 'editCell', rowId: 'a', colId: 'b', weight: 2 }, { op: 'relabel', nodeId: 'a', label: 'A' }])
    assert.throws(() => applyCanvasOperation(meta, op), (e: any) => e.code === 'E_NOT_A_HEADER_OP');
});

test('J-04 SourcePatch: splice is half-open, overlaps are refused, replaced comments are kept', async () => {
  const { applySourcePatch, mergeSourcePatches } = await canvas();
  const src = 'matrix dsm\n  sparse:\n    %% keep me\n    (a, b) = 1\n    (b, c) = 1';
  assert.equal(applySourcePatch(src, { startLine: 4, endLine: 5, lines: ['    (a, b) = 2'] }), 'matrix dsm\n  sparse:\n    %% keep me\n    (a, b) = 2\n    (b, c) = 1');
  assert.throws(() => mergeSourcePatches(src, [{ startLine: 2, endLine: 4, lines: [] }, { startLine: 3, endLine: 5, lines: [] }]), (e: any) => e.code === 'E_PATCH_OVERLAP');
  const merged = mergeSourcePatches(src, [{ startLine: 3, endLine: 5, lines: ['    (a, b) = 3'] }]);
  const out = merged.reduceRight((s: string, p: any) => applySourcePatch(s, p), src);
  assert.equal(out, 'matrix dsm\n  sparse:\n    (a, b) = 3\n    %% keep me\n    (b, c) = 1');
});
