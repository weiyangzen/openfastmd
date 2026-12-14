import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matrix, graph, dag, tree, searchTree, wiringDiagram } from '@mallard/core';
import {
  compileDiagramScene,
  compileMatrixScene,
  compileTopologyScene,
  sceneDigest,
  hydrateScene,
} from '../index.ts';

test('neutral graph and matrix adapters share deterministic geometry with general dispatch', () => {
  const m = matrix({
    kind: 'transition',
    rows: ['a', 'b'],
    values: [
      [1, 0],
      [0, 1],
    ],
    rowStochastic: true,
  });
  assert.equal(sceneDigest(compileMatrixScene(m)), sceneDigest(compileDiagramScene(m)));
  for (const ir of [
    graph({ nodes: ['a', 'b'], edges: [['a', 'b']] }),
    dag({ mode: 'hasse', nodes: ['a', 'b'], edges: [['a', 'b']] }),
    tree({ root: { id: 'a', children: [{ id: 'b' }] } }),
  ]) {
    assert.equal(sceneDigest(compileTopologyScene(ir)), sceneDigest(compileDiagramScene(ir)));
  }
  assert.throws(() => compileDiagramScene({ type: 'mathPlot', nodes: [], edges: [] }));
  assert.throws(() => compileTopologyScene({ type: 'opaque', source: 'unknown', keyword: 'unknown' }));
});
test('matrix hydration rejects duplicate row IDs, incomplete cells and inconsistent picks', () => {
  const s = compileMatrixScene(
    matrix({
      kind: 'adjacency',
      rows: ['a', 'b'],
      values: [
        [1, 0],
        [0, 1],
      ],
    }),
  );
  for (const mutate of [
    (cells: any[]) => cells.pop(),
    (cells: any[]) => (cells[1].ref.rowId = 'b'),
    (cells: any[]) => (cells[0].hit.cellRef = { rowId: 'a', colId: 'b' }),
    (cells: any[]) => (cells[0].value = Infinity),
  ]) {
    const copy = structuredClone(s);
    mutate(copy.items.find((i) => i.kind === 'matrixGrid')!.data.cells as any[]);
    assert.throws(() => hydrateScene(copy));
  }
});
test('tree metrics, priors, typed ports and sequence lifelines survive adaptation', () => {
  const s = compileTopologyScene(searchTree({ mode: 'mcts', root: { id: 's', P: 0.3, N: 2, V: 1 } }));
  for (const kind of ['valueMeter', 'metricGrid']) assert.ok(s.items.some((i) => i.kind === kind));
  const w = compileTopologyScene(
    wiringDiagram({
      boxes: [{ id: 'target', outputs: [], inputs: [{ name: 'input', type: 'Text' }] }],
      wires: [],
    }),
  );
  assert.ok(w.items.some((i) => i.kind === 'portRow'));
  const seq = compileDiagramScene({
    type: 'sequence',
    nodes: ['a', 'b'],
    edges: [{ from: 'a', to: 'b', label: 'Hi' }],
  });
  assert.equal(seq.items.filter((i) => i.kind === 'connector').length, 3);
});
