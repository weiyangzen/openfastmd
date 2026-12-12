import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  applyCanvasOperation,
  applySourcePatch,
  BODY_CANVAS_OPS,
  createLinkageMap,
  createOpenStyleSlotContract,
  HEADER_CANVAS_OPS,
  isColorHex,
  isHeaderCanvasOperation,
  isNeutralHex,
  isValidStyleSlotContract,
  mergeSourcePatches,
  OPEN_DARK_STYLE_SLOTS,
  OPEN_LIGHT_STYLE_SLOTS,
  OPEN_MONOCHROME_MARKERS,
  STYLE_SLOT_KEYS,
} from './index.ts';

const span = (line: number, startCol = 1, endCol = 12) => ({
  start: { line, column: startCol, offset: 0 },
  end: { line, column: endCol, offset: 0 },
});

test('applySourcePatch performs 1-based half-open line splices including insert and delete', () => {
  const src = 'a\nb\nc\nd';
  assert.equal(applySourcePatch(src, { startLine: 2, endLine: 4, lines: ['x', 'y', 'z'] }), 'a\nx\ny\nz\nd');
  assert.equal(applySourcePatch(src, { startLine: 3, endLine: 3, lines: ['mid'] }), 'a\nb\nmid\nc\nd');
  assert.equal(applySourcePatch(src, { startLine: 5, endLine: 5, lines: ['e'] }), 'a\nb\nc\nd\ne');
  assert.equal(applySourcePatch(src, { startLine: 2, endLine: 3, lines: [] }), 'a\nc\nd');
  assert.throws(() => applySourcePatch(src, { startLine: 0, endLine: 1, lines: [] }));
  assert.throws(() => applySourcePatch(src, { startLine: 4, endLine: 2, lines: [] }));
  assert.throws(() => applySourcePatch(src, { startLine: 1, endLine: 6, lines: [] }));
});

test('mergeSourcePatches sorts, rejects overlaps with E_PATCH_OVERLAP, and keeps omitted %% comments', () => {
  const src = [
    'flowchart LR',
    '  %% first comment',
    '  a --> b',
    '  %% second comment',
    '  b --> c',
    '  c --> d',
  ].join('\n');

  assert.throws(
    () =>
      mergeSourcePatches(src, [
        { startLine: 2, endLine: 4, lines: [] },
        { startLine: 3, endLine: 5, lines: [] },
      ]),
    (e: { code?: string }) => e.code === 'E_PATCH_OVERLAP',
  );

  // Two pure insertions at the exact same line also collide.
  assert.throws(
    () =>
      mergeSourcePatches(src, [
        { startLine: 3, endLine: 3, lines: ['  x'] },
        { startLine: 3, endLine: 3, lines: ['  y'] },
      ]),
    (e: { code?: string }) => e.code === 'E_PATCH_OVERLAP',
  );

  // Unsorted, touching, non-overlapping patches preserve omitted comments in order.
  const patches = [
    { startLine: 4, endLine: 6, lines: ['  b --> z'] },
    { startLine: 2, endLine: 4, lines: ['  %% first comment', '  a --> x'] },
  ];
  const merged = mergeSourcePatches(src, patches);
  assert.deepEqual(
    merged.map((p) => [p.startLine, p.endLine]),
    [
      [2, 4],
      [4, 6],
    ],
  );
  const out = merged.reduceRight((text, p) => applySourcePatch(text, p), src);
  assert.equal(
    out,
    [
      'flowchart LR',
      '  %% first comment',
      '  a --> x',
      '  b --> z',
      '  %% second comment',
      '  c --> d',
    ].join('\n'),
  );
});

test('applyCanvasOperation handles all header ops purely without mutating frozen inputs', () => {
  const meta = Object.freeze({
    view: 'split' as const,
    sidecar: './keep.mallard.json',
    canvas: Object.freeze({
      nodes: Object.freeze({ a: Object.freeze([10, 20]) as [number, number] }),
      collapsed: Object.freeze(['n2']),
    }),
  });

  const m1 = applyCanvasOperation(meta, { op: 'moveNode', nodeId: 'b', x: 30, y: 40 });
  const m2 = applyCanvasOperation(m1, { op: 'setCollapsed', nodeId: 'n1', collapsed: true });
  const m3 = applyCanvasOperation(m2, { op: 'setCollapsed', nodeId: 'n2', collapsed: true });
  const m4 = applyCanvasOperation(m3, { op: 'setCollapsed', nodeId: 'n2', collapsed: false });
  const m5 = applyCanvasOperation(m4, { op: 'setStyle', preset: 'slot:neutral-wireframe' });
  const m6 = applyCanvasOperation(m5, { op: 'setStyle', background: 'slot:neutral-paper' });
  const m7 = applyCanvasOperation(m6, { op: 'setView', view: 'canvas' });
  const m8 = applyCanvasOperation(m7, { op: 'reorderAxis', order: ['b', 'a'] });

  assert.deepEqual(m8, {
    view: 'canvas',
    sidecar: './keep.mallard.json',
    style: { preset: 'slot:neutral-wireframe', background: 'slot:neutral-paper' },
    canvas: {
      nodes: { a: [10, 20], b: [30, 40] },
      collapsed: ['n1'],
      matrixOrder: ['b', 'a'],
    },
  });

  // Original frozen object remains completely untouched.
  assert.deepEqual(meta.canvas.nodes, { a: [10, 20] });
  assert.deepEqual(meta.canvas.collapsed, ['n2']);
  assert.equal(meta.view, 'split');

  // Works when starting from null metadata.
  const fromNull = applyCanvasOperation(null, { op: 'setView', view: 'matrix' });
  assert.deepEqual(fromNull, { view: 'matrix' });
});

test('applyCanvasOperation rejects body operations with E_NOT_A_HEADER_OP', () => {
  assert.deepEqual([...HEADER_CANVAS_OPS], ['moveNode', 'setCollapsed', 'setStyle', 'setView', 'reorderAxis']);
  assert.deepEqual([...BODY_CANVAS_OPS], ['editCell', 'relabel', 'reconnect']);
  assert.equal(isHeaderCanvasOperation({ op: 'moveNode', nodeId: 'a', x: 1, y: 2 }), true);
  assert.equal(isHeaderCanvasOperation({ op: 'editCell', rowId: 'a', colId: 'b', weight: 1 }), false);

  for (const op of [
    { op: 'editCell', rowId: 'a', colId: 'b', weight: 2 },
    { op: 'relabel', nodeId: 'a', label: 'A' },
    { op: 'reconnect', edgeId: 'e1', from: 'a', to: 'c' },
  ] as const) {
    assert.throws(
      () => applyCanvasOperation({}, op),
      (e: { code?: string }) => e.code === 'E_NOT_A_HEADER_OP',
    );
  }
});

test('createLinkageMap maps cell <-> edgeIds <-> source spans and returns empty for zero cells', () => {
  const map = createLinkageMap([
    { rowId: 'a', colId: 'b', edgeIds: ['e1', 'e2'], spans: [span(3), span(4)] },
    { rowId: 'b', colId: 'c', edgeIds: ['e3'], spans: [span(5)] },
  ]);

  assert.deepEqual(map.select('a', 'b'), [
    { type: 'highlightEdges', edgeIds: ['e1', 'e2'] },
    { type: 'highlightSourceSpans', spans: [span(3), span(4)] },
  ]);
  assert.deepEqual(map.select('c', 'a'), [
    { type: 'highlightEdges', edgeIds: [] },
    { type: 'highlightSourceSpans', spans: [] },
  ]);
  assert.deepEqual(map.cellOfEdge('e2'), { rowId: 'a', colId: 'b' });
  assert.deepEqual(map.cellOfEdge('e3'), { rowId: 'b', colId: 'c' });
  assert.equal(map.cellOfEdge('missing'), null);
});

test('StyleSlotContract enforces chromaMax=0 neutral hex on open slots and declarative closed extension', () => {
  assert.deepEqual([...STYLE_SLOT_KEYS], ['background', 'surface', 'text', 'edge', 'accent']);
  assert.equal(OPEN_MONOCHROME_MARKERS.cycleBadge, '[CYCLE]');
  assert.equal(isValidStyleSlotContract(OPEN_LIGHT_STYLE_SLOTS), true);
  assert.equal(isValidStyleSlotContract(OPEN_DARK_STYLE_SLOTS), true);
  assert.equal(isValidStyleSlotContract(createOpenStyleSlotContract('dark')), true);

  const nonNeutral = ['#', '12', '34', '56'].join('');
  assert.equal(isNeutralHex('#525252'), true);
  assert.equal(isNeutralHex(nonNeutral), false);
  assert.equal(isColorHex(nonNeutral), true);

  assert.equal(
    isValidStyleSlotContract({
      ...createOpenStyleSlotContract('light'),
      slots: { ...OPEN_LIGHT_STYLE_SLOTS.slots, accent: nonNeutral },
    }),
    false,
  );

  assert.equal(
    isValidStyleSlotContract({
      edition: 'closed',
      colorMode: 'polychrome',
      polarity: 'dark',
      preset: 'slot:extension-sample',
      slots: { ...OPEN_DARK_STYLE_SLOTS.slots, accent: nonNeutral },
    }),
    true,
  );
});
