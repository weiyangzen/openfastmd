import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fromIncidenceMatrix,
  fromMatrixToGraph,
  matrix as coreMatrix,
  toAdjacencyMatrix,
  validate as coreValidate,
} from '@mallard/core';
import { applySourcePatch, mergeSourcePatches } from '@mallard/canvas-contract';
import { decodeFence } from '@mallard/envelope';
import { diagramIds, matrixLinkage, parse, reorder, serialize } from './index.ts';

const errors = (res: ReturnType<typeof parse>) =>
  res.diagnostics.filter((d) => d.severity === 'error');

const cellValue = (ir: ReturnType<typeof parse>['ir'], r: string, c: string): number =>
  ir.values[ir.rows.indexOf(r)][(ir.cols ?? ir.rows).indexOf(c)];

test('diagramIds exports matrix and parse handles all kinds and keyword aliases', () => {
  assert.deepEqual([...diagramIds], ['matrix']);

  const kinds: Array<[string, string]> = [
    ['matrix adjacency', 'adjacency'],
    ['matrix dsm', 'dsm'],
    ['matrix transition', 'transition'],
    ['matrix incidence', 'incidence'],
    ['matrix attention', 'attention'],
    ['matrix alignment', 'alignment'],
    ['matrix confusion', 'confusion'],
    ['matrix weighted', 'adjacency'],
    ['adjMatrix', 'adjacency'],
    ['dsm', 'dsm'],
    ['transitionMatrix', 'transition'],
    ['incidenceMatrix', 'incidence'],
    ['attentionMatrix', 'attention'],
    ['alignmentMatrix', 'alignment'],
    ['confusionMatrix', 'confusion'],
    ['weightedMatrix', 'adjacency'],
  ];

  for (const [hdr, expectedKind] of kinds) {
    const src = `${hdr}\n  axes: [a, b]\n  sparse:\n    (a, b) = 1`;
    const res = parse(src);
    assert.deepEqual(errors(res), [], hdr);
    assert.equal(res.ir.kind, expectedKind, hdr);
    assert.equal(serialize(res.ir), src, `lossless round-trip: ${hdr}`);
    assert.equal(serialize(parse(serialize(res.ir)).ir), src);
  }
});

test('sparse DSM parses comments, directives, labels, attrs, quoted axes, and negative weights losslessly', () => {
  const src = [
    '%%{init: {"theme": "base"}}%%',
    '%% top-level note',
    'matrix dsm',
    '  accTitle: Module Coupling',
    '  accDescr: Tracks dependencies and feedback cycles',
    '  order: topological',
    '  axes: ["Node A", core, open-surface, studio]',
    '  symmetric: false',
    '  sparse:',
    '    ("Node A", core) = 1.5 "schema" %% keep inline',
    '    (core, open-surface) = 1 "port"',
    '    (core, studio) = 1 "dep"',
    '    (studio, core) = -0.5 "feedback?" [flag=cycle_violation]',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(errors(res), []);
  assert.equal(res.ir.kind, 'dsm');
  assert.equal(res.ir.order, 'topological');
  assert.equal(res.ir.accTitle, 'Module Coupling');
  assert.equal(cellValue(res.ir, 'Node A', 'core'), 1.5);
  assert.equal(cellValue(res.ir, 'core', 'open-surface'), 1);
  assert.equal(cellValue(res.ir, 'studio', 'core'), -0.5);
  assert.ok(Array.isArray(res.ir.computedOrder) && res.ir.computedOrder.length === 4);
  assert.ok(Array.isArray(res.ir.feedback) && res.ir.feedback.length === 1);
  assert.equal(res.ir.sparse?.[3].feedback, true);
  assert.equal(res.ir.sparse?.[3].attrs?.flag, 'cycle_violation');

  const s1 = serialize(res.ir);
  assert.equal(s1, src);
  assert.equal(serialize(parse(s1).ir), s1);
});

test('directive aliases, implicit axes, multi-line axes, and separator rows parse cleanly', () => {
  const aliased = [
    'matrix',
    '  kind: markov',
    '  reorder: rcm',
    '  nodes: [',
    '    s0,',
    '    s1',
    '  ]',
    '  row_stochastic: true',
    '  dense:',
    '    |    | s0  | s1  |',
    '    | -- | --- | --- |',
    '    | s0 | 0.25 | 0.75 |',
    '    | s1 | 0.50 | 0.50 |',
  ].join('\n');

  const r1 = parse(aliased);
  assert.deepEqual(errors(r1), []);
  assert.equal(r1.ir.kind, 'transition');
  assert.equal(r1.ir.order, 'rcm');
  assert.equal(r1.ir.rowStochastic, true);
  assert.deepEqual(r1.ir.rows, ['s0', 's1']);
  assert.equal(cellValue(r1.ir, 's0', 's1'), 0.75);
  assert.equal(serialize(r1.ir), aliased);

  const implicitSparse = 'matrix adjacency\n  (u, v) = 2\n  (u, v) = 3';
  const r2 = parse(implicitSparse);
  assert.deepEqual(errors(r2), []);
  assert.deepEqual(r2.ir.rows, ['u', 'v']);
  assert.equal(cellValue(r2.ir, 'u', 'v'), 5);
  assert.equal(r2.ir.edgeIds?.[0][1].length, 2);
  assert.equal(serialize(r2.ir), implicitSparse);

  const implicitDense = 'matrix incidence\n  dense:\n    |   | e1 | e2 |\n    | x | 1  | 0  |\n    | y | -1 | 1  |\n';
  const r3 = parse(implicitDense);
  assert.deepEqual(errors(r3), []);
  assert.deepEqual(r3.ir.rows, ['x', 'y']);
  assert.deepEqual(r3.ir.cols, ['e1', 'e2']);
  assert.equal(cellValue(r3.ir, 'y', 'e1'), -1);
  assert.equal(serialize(r3.ir), implicitDense);
});

test('permuted dense table columns and rows align back to declared axes order', () => {
  const src = [
    'matrix incidence',
    '  rows: [Alice, Bob]',
    '  cols: [e1, e2]',
    '  dense:',
    '    |       | e2 | e1 |',
    '    | Bob   | -1 | 1  |',
    '    | Alice | 0  | 1  |',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(errors(res), []);
  assert.deepEqual(res.ir.rows, ['Alice', 'Bob']);
  assert.deepEqual(res.ir.cols, ['e1', 'e2']);
  assert.deepEqual(res.ir.values, [
    [1, 0],
    [1, -1],
  ]);
  assert.equal(serialize(res.ir), src);
});

test('validation reports exact 1-based line/column diagnostics for all matrix invariants', () => {
  const notSquare = 'matrix dsm\n  rows: [a, b]\n  cols: [a, b, c]\n  dense:\n    |   | a | b | c |\n    | a | 0 | 1 | 0 |\n    | b | 1 | 0 | 1 |';
  const e1 = errors(parse(notSquare));
  assert.ok(e1.some((d) => d.code === 'E_MATRIX_NOT_SQUARE' && d.line === 3 && d.column >= 1));

  const ragged = 'matrix dsm\n  axes: [a, b, c]\n  dense:\n    |   | a | b | c |\n    | a | 0 | 1 | 0 |\n    | b | 0 | 0 |\n    | c | 1 | 0 | 0 |';
  const e2 = errors(parse(ragged));
  assert.ok(e2.some((d) => d.code === 'E_MATRIX_DIMENSION' && d.line === 6 && d.column >= 1));

  const rowStochastic = 'matrix transition\n  axes: [A, B]\n  rowStochastic: true\n  sparse:\n    (A, B) = 0.5\n    (B, A) = 1';
  const e3 = errors(parse(rowStochastic));
  assert.ok(e3.some((d) => d.code === 'E_ROW_STOCHASTIC' && d.line === 5 && d.column >= 1));

  const tolOk = 'matrix transition\n  axes: [A, B]\n  rowStochastic: true\n  dense:\n    |   | A | B |\n    | A | 0.4 | 0.6000004 |\n    | B | 0.5 | 0.5 |';
  assert.deepEqual(errors(parse(tolOk)), []);

  const asym = 'matrix adjacency\n  axes: [a, b, c]\n  symmetric: true\n  sparse:\n    (a, b) = 1\n    (b, a) = 1\n    (b, c) = 1';
  const e4 = errors(parse(asym));
  assert.ok(e4.some((d) => d.code === 'E_MATRIX_NOT_SYMMETRIC' && d.line === 7 && d.column >= 1));

  const unknownAxis = 'matrix dsm\n  axes: [spec, core]\n  sparse:\n    (spec, core) = 1\n    (core, studio) = 1';
  const e5 = errors(parse(unknownAxis));
  assert.ok(e5.some((d) => d.code === 'E_MATRIX_UNKNOWN_AXIS' && d.line === 5 && d.column >= 1));

  const unknownDenseCol = 'matrix dsm\n  axes: [a, b]\n  dense:\n    |   | a | z |\n    | a | 0 | 1 |\n    | b | 1 | 0 |';
  const e6 = errors(parse(unknownDenseCol));
  assert.ok(e6.some((d) => d.code === 'E_MATRIX_UNKNOWN_AXIS' && d.line === 4 && d.column >= 1));

  const badSyntax = 'matrix dsm\n  axes: [a, b\n  order: bogus\n  sparse:\n    (a, b) = nope';
  const e7 = errors(parse(badSyntax));
  assert.ok(e7.some((d) => d.code === 'E_UNCLOSED_BRACKET' && d.line === 2));
  assert.ok(e7.some((d) => d.code === 'E_SYNTAX' && d.line === 3));
  assert.ok(e7.some((d) => d.code === 'E_SYNTAX' && d.line === 5));
});

test('YAML frontmatter shifts diagnostic lines and survives round-trip verbatim', () => {
  const src = [
    '---',
    'mallard:',
    '  view: split',
    '  canvas:',
    '    matrixOrder: [c, a, b]',
    '---',
    'matrix adjacency',
    '  axes: [a, b, c]',
    '  order: manual',
    '  symmetric: true',
    '  sparse:',
    '    (a, b) = 1 "ok"',
    '    (b, a) = 1 "ok"',
    '    (b, c) = 2',
  ].join('\n');

  const res = parse(src);
  assert.equal(decodeFence(src).mallard?.view, 'split');
  assert.deepEqual(res.ir.computedOrder, ['c', 'a', 'b']);
  const errs = errors(res);
  assert.ok(errs.some((d) => d.code === 'E_MATRIX_NOT_SYMMETRIC' && d.line === 14 && d.column >= 1));
  assert.equal(serialize(res.ir), src);
});

test('integrates with @mallard/core builders, reorder(), bijections, and JSON serialization', () => {
  const built = coreMatrix({
    kind: 'dsm',
    rows: ['a', 'b', 'c'],
    values: [
      [0, 1, 0],
      [0, 0, 1],
      [1, 0, 0],
    ],
  });
  const s1 = serialize(built);
  const parsed = parse(s1);
  assert.deepEqual(errors(parsed), []);
  assert.deepEqual(coreValidate(parsed.ir), []);
  assert.equal(serialize(parsed.ir), s1);

  const reorderedTop = reorder(parsed.ir, 'topological');
  assert.equal(reorderedTop.feedback.length, 1);
  const reSerialized = serialize(reorderedTop.matrix);
  const reParsed = parse(reSerialized);
  assert.deepEqual(errors(reParsed), []);
  assert.equal(serialize(reParsed.ir), reSerialized);

  const rcmRes = reorder(parsed.ir, 'rcm');
  assert.deepEqual([...rcmRes.order].sort(), ['a', 'b', 'c']);
  const specRes = reorder(parsed.ir, 'spectral');
  assert.deepEqual([...specRes.order].sort(), ['a', 'b', 'c']);
  const manRes = reorder(parsed.ir, 'manual', { order: ['c', 'b', 'a'] });
  assert.deepEqual(manRes.order, ['c', 'b', 'a']);

  const g = fromMatrixToGraph(parsed.ir);
  assert.equal(g.edges.length, 3);
  const adj = toAdjacencyMatrix(parsed.ir);
  assert.deepEqual(adj.values, built.values);

  const incSrc = 'matrix incidence\n  rows: [v1, v2]\n  cols: [e1]\n  dense:\n    |    | e1 |\n    | v1 | -1 |\n    | v2 | 1  |';
  const hg = fromIncidenceMatrix(parse(incSrc).ir);
  assert.equal(hg.mode, 'directed');
  assert.deepEqual(hg.edges[0].tail, ['v1']);
  assert.deepEqual(hg.edges[0].head, ['v2']);

  const jsonClone = JSON.parse(JSON.stringify(parsed.ir));
  assert.equal(serialize(jsonClone), s1);
});

test('matrixLinkage maps sparse and dense cells to spans/edgeIds and editCell produces exact SourcePatch', () => {
  const srcWithFm = [
    '---',
    'mallard:',
    '  view: split',
    '---',
    'matrix dsm',
    '  axes: [plan, gate, ship]',
    '  sparse:',
    '    (plan, gate) = 1 "review" [flag=gate] %% edge comment',
    '    (gate, ship) = 1 "approve"',
  ].join('\n');

  const link = matrixLinkage(srcWithFm);
  assert.equal(link.cells.length, 2);
  const planGate = link.cells.find((c) => c.rowId === 'plan' && c.colId === 'gate');
  assert.ok(planGate);
  assert.equal(planGate.edgeIds.length, 1);
  assert.equal(planGate.spans[0].start.line, 8);
  assert.deepEqual(link.cellOfEdge(planGate.edgeIds[0]), { rowId: 'plan', colId: 'gate' });
  assert.equal(link.select('ship', 'plan')[0].edgeIds.length, 0);

  // Update existing cell preserving label, attrs, and inline comment
  const p1 = link.editCell('plan', 'gate', 3.5);
  const out1 = applySourcePatch(srcWithFm, p1);
  const r1 = parse(out1);
  assert.equal(cellValue(r1.ir, 'plan', 'gate'), 3.5);
  assert.equal(r1.ir.sparse?.[0].label, 'review');
  assert.equal(r1.ir.sparse?.[0].attrs?.flag, 'gate');
  assert.equal(r1.ir.sparse?.[0].inlineComment, '%% edge comment');
  assert.equal(decodeFence(out1).mallard?.view, 'split');

  // Update label explicitly
  const p2 = link.editCell('gate', 'ship', 2, 'released');
  const out2 = applySourcePatch(srcWithFm, p2);
  assert.equal(parse(out2).ir.sparse?.[1].label, 'released');

  // Append new sparse entry and merge non-overlapping patches
  const p3 = link.editCell('gate', 'plan', 0.5, 'reject');
  const merged = mergeSourcePatches(srcWithFm, [p1, p3]);
  const outMerged = merged.reduceRight((acc, p) => applySourcePatch(acc, p), srcWithFm);
  const rMerged = parse(outMerged);
  assert.equal(cellValue(rMerged.ir, 'plan', 'gate'), 3.5);
  assert.equal(cellValue(rMerged.ir, 'gate', 'plan'), 0.5);

  // Dense cell linkage & editCell preserves alignment and fixes rowStochastic
  const denseSrc = [
    'matrix transition',
    '  axes: [P, C, R]',
    '  rowStochastic: true',
    '  dense:',
    '    |   | P   | C   | R   |',
    '    | P | 0.2 | 0.8 | 0.2 |',
    '    | C | 0.1 | 0.2 | 0.7 |',
    '    | R | 0.15 | 0.55 | 0.3 |',
  ].join('\n');
  const dLink = matrixLinkage(denseSrc);
  const pc = dLink.cells.find((c) => c.rowId === 'P' && c.colId === 'C');
  assert.ok(pc);
  assert.equal(pc.spans[0].start.line, 6);
  const dFixed = applySourcePatch(denseSrc, dLink.editCell('P', 'C', 0.6));
  const dParsed = parse(dFixed);
  assert.deepEqual(errors(dParsed), []);
  assert.equal(cellValue(dParsed.ir, 'P', 'C'), 0.6);

  // Empty matrix without sparse: creates sparse block on editCell
  const emptySrc = 'matrix dsm\n  axes: [x, y]\n';
  const emptyPatched = applySourcePatch(emptySrc, matrixLinkage(emptySrc).editCell('x', 'y', 4));
  const emptyParsed = parse(emptyPatched);
  assert.deepEqual(errors(emptyParsed), []);
  assert.equal(cellValue(emptyParsed.ir, 'x', 'y'), 4);

  // Undeclared axis editCell throws E_MATRIX_UNKNOWN_AXIS
  assert.throws(
    () => matrixLinkage(emptySrc).editCell('x', 'missing', 1),
    (e: unknown) => (e as { code?: string }).code === 'E_MATRIX_UNKNOWN_AXIS',
  );
});
