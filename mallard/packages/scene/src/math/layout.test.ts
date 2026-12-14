import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import * as scene from '../index.ts';
const a = { id: 'a', label: 'A' },
  b = { id: 'b', label: 'B' },
  c = { id: 'c', label: 'C' },
  d = { id: 'd', label: 'D' };
test('square corners, hooks, waves and canonical opposing arrow lanes', () => {
  const ir = core.commutativeDiagram({
    objects: [a, b, c, d].map((n, i) => ({ ...n, row: (i >> 1) - 1, col: i % 2 })),
    arrows: [
      { id: 'p', from: 'a', to: 'b', arrow: 'hook->' },
      { id: 'q', from: 'a', to: 'c', arrow: '~>' },
      { id: 'r', from: 'c', to: 'd', arrow: '->>' },
      { id: 's', from: 'b', to: 'd', arrow: '=>' },
      { id: 'f', from: 'b', to: 'a', arrow: '-->' },
    ],
    corners: [
      { kind: 'pullback', vertex: 'a' },
      { kind: 'pushout', vertex: 'd' },
    ],
  });
  const s = scene.compileCommutativeScene(ir);
  const edges = s.items.filter((i) => i.kind === 'connector');
  assert.equal(edges[0].data.start, 'hook');
  assert.ok(edges[1].data.path.length > 3);
  assert.equal(edges[2].data.end, 'double');
  assert.equal(edges[3].data.end, 'open');
  assert.notEqual(edges[0].data.path[1][2], edges[4].data.path[1][2]);
  assert.ok(s.items.some((i) => i.kind === 'mathGlyph' && i.data.run.text === '⌟'));
  assert.ok(s.items.some((i) => i.kind === 'mathGlyph' && i.data.run.text === '⌜'));
});
test('commutative routes reject intervening frames and reserve the maximum bend', () => {
  const objects = [a, b, c].map((n, i) => ({ ...n, row: 0, col: i }));
  const arrow = { id: 'p', from: 'a', to: 'c', arrow: '->' as const };
  const blocked = core.commutativeDiagram({ objects, arrows: [arrow], corners: [] });
  assert.throws(() => scene.compileCommutativeScene(blocked), { code: 'E_COMM_LAYOUT' });
  const bent = core.commutativeDiagram({
    objects: [objects[0], objects[2]],
    arrows: Array.from({ length: 8 }, (_, i) => ({ ...arrow, id: 'e' + i, bend: -48 })),
    corners: [],
  });
  const s = scene.compileCommutativeScene(bent);
  assert.equal(s.items.filter((i) => i.kind === 'connector').length, 8);
});
test('order ranks rise from minima, omit transitive connectors and emphasize joins', () => {
  const ir = core.hasseDiagram({
    elements: [a, b, c, d],
    reduce: true,
    bottom: 'a',
    top: 'd',
    emphasis: [{ kind: 'join', a: 'b', b: 'c', result: 'd' }],
    relations: ['ab', 'ac', 'bd', 'cd', 'ad'].map(([from, to], i) => ({ from, to, id: 'r.' + (i + 1) })),
  });
  const s = scene.compileHasseScene(ir);
  const edges = s.items.filter((i) => i.kind === 'connector');
  assert.equal(edges.length, 4);
  assert.equal(edges.filter((e) => e.data.line === 'heavy').length, 2);
  assert.ok(edges.every((e) => e.data.end === 'none'));
  const nodes = s.items.filter((i) => i.kind === 'nodeFrame');
  assert.ok(nodes[0].bounds[1] > nodes[3].bounds[1]);
  assert.equal(s.items.filter((i) => i.kind === 'statusBadge').length, 2);
});
test('single-element orders leave space for both bounds and both emphasis marks', () => {
  const ir = core.hasseDiagram({
    elements: [a],
    top: 'a',
    bottom: 'a',
    reduce: true,
    relations: [],
    emphasis: (['join', 'meet'] as const).map((kind) => ({ kind, a: 'a', b: 'a', result: 'a' })),
  });
  const s = scene.compileHasseScene(ir);
  const badges = s.items.filter((it) => it.kind === 'statusBadge');
  assert.equal(badges.length, 1);
  assert.equal(badges[0].data.label.text, '⊥ ⊤ join meet');
});
test('proof bars use immediate ink width and ignore the rule name', () => {
  const ir = core.proofTree({
    nodes: [
      { ...a, label: 'abcdef', kind: 'assume', mark: 1 },
      { ...b, label: 'abcdefgh', kind: 'infer', rule: 'long inference', discharges: [1], premises: ['a'] },
    ],
    root: 'b',
  });
  const s = scene.compileProofTreeScene(ir);
  const bar = s.items.find((i) => i.kind === 'proofBar')!;
  assert.equal(
    bar.data.right - bar.data.left,
    Math.max(scene.measure('[abcdef]1'), scene.measure('abcdefgh')) + 8,
  );
  assert.equal(bar.data.rule.at[0], bar.data.right + 8);
  assert.equal(bar.data.discharge[0].text, '[1]');
});
test('Euler atomic paths close, preserve holes and combine overlapping shade requests once', () => {
  for (const sets of [
    [a, b],
    [a, b, c],
  ]) {
    const ir = core.vennDiagram({
      universe: 'Ω',
      sets,
      relations: [{ id: 'r.1', relation: 'subset', from: 'a', to: 'b' }],
      regions: [
        { expr: { set: 'b' }, shade: true },
        { expr: { set: 'a' }, label: 'inside', shade: true },
      ],
    });
    const s = scene.compileVennScene(ir);
    const fills = s.items
      .filter((i) => i.kind === 'vennRegion')
      .map((i) => i.data)
      .filter((d) => d.paint === 'shade');
    assert.equal(new Set(fills.map((f) => f.mask)).size, fills.length);
    assert.ok(fills.every((f) => f.loops.every((p) => p.at(-1)![0] === 'Z')));
    if (sets.length === 2) assert.ok(fills.some((d) => d.loops.length === 2));
  }
});
test('2- and 3-circle default templates trace every realizable atom', () => {
  for (const sets of [
    [a, b],
    [a, b, c],
  ]) {
    const s = scene.compileVennScene(core.vennDiagram({ universe: 'Ω', sets, relations: [], regions: [] }));
    assert.equal(s.items.filter((i) => i.kind === 'vennRegion' && i.data.mask).length, 2 ** sets.length - 1);
  }
});
const axes = { x: [-2, 2] as const, y: [-2, 2] as const };
test('numeric geometry clips gaps, separates integral signs and emits a real tangent', () => {
  const ir = core.mathPlot({
    ...axes,
    samples: 96,
    curves: [
      { id: 'f', expr: core.parseExpression('1/x') },
      { id: 'g', expr: core.parseExpression('x') },
    ],
    overlays: [
      { kind: 'integral', curve: 'g', a: -1, b: 1 },
      { kind: 'tangent', curve: 'g', x0: 0 },
    ],
  });
  const s = scene.compileMathPlotScene(ir);
  const pole = s.items.find((i) => i.kind === 'connector' && i.hit?.nodeId === 'f');
  assert.ok(pole?.kind === 'connector');
  assert.equal(pole.data.path.filter((seg) => seg[0] === 'M').length, 2);
  assert.equal(s.items.filter((i) => i.kind === 'contourHull').length, 2);
  assert.ok(s.items.some((i) => i.kind === 'axisPlot' && i.data.xTicks.length <= 12));
});
test('phase arrows, streamline vertex count and stationary point glyph', () => {
  const ir = core.phasePortrait({
    ...axes,
    dx: core.parseExpression('-y', true),
    dy: core.parseExpression('x'),
    grid: 16,
    mode: 'normalized',
    steps: 250,
    dt: 0.025,
    seeds: [{ point: [1, 0] }],
    equilibria: [{ kind: 'center', point: [0, 0] }],
  });
  const s = scene.compilePhasePortraitScene(ir);
  assert.equal(s.items.filter((i) => i.kind === 'vectorArrow').length, 256);
  assert.equal(s.items.find((i) => i.kind === 'connector')!.data.path.length, 251);
  assert.ok(s.items.some((i) => i.kind === 'mathGlyph' && i.data.run.text === '⊙'));
  assert.equal(scene.sceneDigest(s), scene.sceneDigest(scene.compileDiagramScene(ir)));
});
test('Markov all views, absorbing rings, self-loops, split linkage, permutation and exact tiny p', () => {
  const ir = core.markovChain({
    states: [a, b].map((v, i) => ({ ...v, absorbing: !!i, accepting: !!i, initial: !i })),
    edges: [
      ['a', 'a', '1e-12'],
      ['a', 'b', '0.999999999999'],
      ['b', 'b', '1'],
    ].map(([from, to, lexeme], i) => ({ id: 'e' + i, from, to, p: Number(lexeme), lexeme })),
  });
  const s = scene.compileMarkovScene(ir, 'split');
  assert.ok(s.items.some((i) => i.kind === 'connector' && i.data.path[1][0] === 'C'));
  assert.ok(s.items.some((i) => i.kind === 'nodeFrame' && i.data.rings === 2));
  const matrix = s.items.find((i) => i.kind === 'matrixGrid')!;
  assert.equal(matrix.data.cells[0].label.text, '1e-12');
  assert.deepEqual(matrix.data.cells[2].edgeIds, []);
  assert.equal(matrix.data.cells[1].hit?.cellRef?.rowId, 'a');
  assert.ok(!scene.compileMarkovScene(ir, 'graph').items.some((i) => i.kind === 'matrixGrid'));
  const reversed = scene.compileMarkovScene(ir, { view: 'matrix', order: ['b', 'a'] });
  assert.equal(reversed.items.find((i) => i.kind === 'matrixGrid')!.data.cells[0].ref.rowId, 'b');
  assert.ok(!reversed.items.some((i) => i.kind === 'nodeFrame'));
});

test('asymmetric proof layouts quantize bar endpoints at every level', () => {
  const nodes: core.Judgement[] = [{ id: 'a', kind: 'assume', label: 'A', span: core.emptySpan }];
  for (let i = 0; i < 20; i++) {
    nodes.push({ id: 'a' + i, kind: 'assume', label: 'X', span: core.emptySpan });
    nodes.push({
      id: 'i' + i,
      kind: 'infer',
      rule: 'Y',
      discharges: [],
      premises: [i ? 'i' + (i - 1) : 'a', 'a' + i],
      label: 'c',
      span: core.emptySpan,
    });
  }
  const ir = core.proofTree({ root: 'i19', nodes });
  assert.equal(scene.compileProofTreeScene(ir).items.filter((i) => i.kind === 'proofBar').length, 20);
});
