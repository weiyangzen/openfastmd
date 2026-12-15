import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  matrix,
  graph,
  dag,
  tree,
  searchTree,
  wiringDiagram,
  petriNet,
  behaviorTree,
  hypergraph,
  type MallardDocumentIR,
} from '@mallard/core';
import {
  compileDiagramScene,
  compileMatrixScene,
  compileTopologyScene,
  sceneDigest,
  hydrateScene,
  inside,
  overlap,
  runBox,
  type Box,
  type SceneIR,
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

function clean(ir: MallardDocumentIR) {
  const s = compileDiagramScene(ir);
  assert.doesNotMatch(
    JSON.stringify(s),
    /mallard-inhibitor|\[HUMAN\]|\[PV\]|\[PRUNED|\[\+\]|\[TRACE\]|\[latent\]|\[back\]| · do\(/,
  );
  assert.equal(sceneDigest(s), sceneDigest(compileTopologyScene(ir)));
  return s;
}
function badges(s: SceneIR) {
  return s.items.filter((i) => i.kind === 'statusBadge').map((i) => [i.data.label.text, i.role, i.data.mark]);
}
function separate(bounds: Box[]) {
  bounds.forEach((a, i) => {
    for (const b of bounds.slice(i + 1)) assert.ok(!overlap(a, b), 'overlap between ' + a + ' and ' + b);
  });
}

test('Petri places contain geometric markings and inhibitors get their own hollow terminal', () => {
  const s = clean(
    petriNet({
      places: Array.from({ length: 7 }, (_, tokens) => ({
        id: 'p' + tokens,
        label: 'Queue ' + tokens,
        tokens,
      })),
      transitions: [{ id: 'go', label: 'Approve', gate: 'human' }],
      arcs: [
        { id: 'stop', from: 'p0', to: 'go', inhibitor: true },
        { from: 'p1', to: 'go', weight: 3 },
      ],
    }),
  );
  const places = s.items.filter((i) => i.kind === 'nodeFrame' && i.hit?.nodeId);
  assert.equal(places.length, 7);
  const dots = s.items.filter((i) => i.kind === 'vectorIcon').filter((i) => i.data.name === 'token');
  assert.equal(dots.length, 15);
  for (const [i, place] of places.entries()) {
    assert.equal(place.bounds[2], place.bounds[3]);
    assert.equal(place.hit?.label, 'Queue ' + i);
    assert.equal(
      dots.filter((d) => inside(place.bounds, d.bounds) && d.data.mode === 'fill').length,
      i <= 5 ? i : 0,
    );
  }
  const bar = s.items.find((i) => i.kind === 'vectorIcon' && i.data.name === 'transitionBar')!;
  assert.ok(bar.bounds[3] > 4 * bar.bounds[2]);
  assert.equal(bar.hit?.label, 'Approve');
  assert.deepEqual(badges(s), [
    ['6', 'primary', 'none'],
    ['Human', 'warning', 'bang'],
  ]);
  const [stop, normal] = s.items.filter((i) => i.kind === 'connector');
  assert.equal(stop.data.end, 'none');
  assert.equal(normal.data.end, 'arrow');
  assert.notDeepEqual(stop.data.path.at(-1)?.slice(-2), normal.data.path.at(-1)?.slice(-2));
  const terminal = s.items.filter((i) => i.kind === 'nodeFrame').find((i) => i.hit?.edgeId === 'stop')!;
  assert.equal(terminal.data.outline, 'ellipse');
  assert.ok(terminal.bounds[2] <= 16);
  assert.deepEqual(
    s.items.filter((i) => i.kind === 'annotationPill').map((i) => i.data.label.text),
    ['3'],
  );
  separate([
    ...dots.map((d) => d.bounds),
    ...s.items.filter((i) => i.kind === 'mathGlyph' || i.kind === 'statusBadge').map((i) => i.bounds),
  ]);
});

test('behavior cards separate kind, title and all five status marks', () => {
  const kinds = ['seq', 'fallback', 'parallel', 'retry', 'timeout', 'humanGate', 'cond', 'act'];
  const states = ['running', 'success', 'failure', 'idle', undefined, 'blocked_human'];
  const nodes = kinds.map((kind, i) => ({ id: 'b' + i, label: 'Step ' + i, kind, status: states[i] }));
  const s = clean(behaviorTree({ ...nodes[0], children: nodes.slice(1) }));
  assert.deepEqual(
    s.items.filter((i) => i.kind === 'nodeFrame').map((i) => i.data.heading?.text),
    nodes.map((n) => n.label),
  );
  assert.deepEqual(
    s.items.filter((i) => i.kind === 'mathGlyph').map((i) => i.data.run.text),
    kinds,
  );
  assert.deepEqual(badges(s), [
    ['running', 'accent', 'dot'],
    ['success', 'success', 'check'],
    ['failure', 'danger', 'cross'],
    ['idle', 'muted', 'none'],
    ['Human approval', 'warning', 'bang'],
  ]);
});

test('search cards have distinct badge, metric and prior rows and retain collapse counts', () => {
  const s = clean(
    searchTree({
      mode: 'mcts',
      collapsePruned: true,
      root: {
        id: 'a',
        label: 'Opening',
        pv: true,
        status: 'verified',
        N: 120,
        V: -0.3,
        P: 0,
        children: [
          { id: 'b', status: 'pruned', children: [{ id: 'hidden' }] },
          { id: 'c', attrs: { collapsed: true }, children: [{ id: 'skip' }] },
        ],
      },
    }),
  );
  const frames = s.items.filter((i) => i.kind === 'nodeFrame');
  assert.deepEqual(
    frames.map((i) => i.data.heading?.text),
    ['Opening', 'b', 'c'],
  );
  assert.deepEqual(badges(s), [
    ['PV', 'accent', 'check'],
    ['verified', 'success', 'check'],
    ['pruned', 'muted', 'none'],
    ['1 hidden', 'muted', 'none'],
    ['1 hidden', 'muted', 'none'],
  ]);
  const grid = s.items.find((i) => i.kind === 'metricGrid')!;
  assert.deepEqual(
    grid.data.items.map((c) => [c.key.text, c.value.text]),
    [
      ['N', '120'],
      ['V', '-0.3'],
    ],
  );
  const meter = s.items.find((i) => i.kind === 'valueMeter')!;
  assert.equal(meter.data.label?.text, 'P');
  assert.equal(meter.data.value, 0);
  const content = s.items.filter((i) => i.layer === 'content');
  for (const item of content) assert.ok(frames.some((f) => inside(f.bounds, item.bounds)));
  separate([...content.map((i) => i.bounds), ...frames.map((i) => runBox(i.data.heading!))]);
});

test('interventions sever incoming edges only and preserve bidirectional confounders', () => {
  const ir = dag({
    mode: 'causal',
    nodes: ['Z', { id: 'X', label: 'Treatment' }, 'Y', { id: 'U', attrs: { latent: true } }],
    edges: [
      { from: 'Z', to: 'X', label: 'cause' },
      { from: 'X', to: 'Y' },
      { from: 'U', to: 'Y', attrs: { confounder: true } },
    ],
    interventions: [{ variable: 'X', value: 1 }],
  });
  for (const type of ['dag', 'causalDag']) {
    const s = clean({ ...ir, type });
    assert.deepEqual(badges(s), [['do(X=1)', 'warning', 'bang']]);
    const frames = s.items.filter((i) => i.kind === 'nodeFrame');
    assert.equal(frames[1].data.heading?.text, 'Treatment');
    assert.equal(frames[3].data.outline, 'ellipse');
    assert.equal(frames[3].role, 'secondary');
    const [severed, out, confounder] = s.items.filter((i) => i.kind === 'connector');
    assert.equal(severed.role, 'muted');
    assert.equal(severed.data.line, 'dashed');
    assert.equal(out.data.line, 'solid');
    assert.equal(confounder.data.start, 'arrow');
    assert.equal(confounder.data.end, 'arrow');
    const cuts = s.items.filter((i) => i.kind === 'vectorIcon' && i.data.name === 'cut');
    assert.equal(cuts.length, 1);
    assert.equal(cuts[0].hit?.edgeId, severed.hit?.edgeId);
    const [x, y, w, h] = cuts[0].bounds;
    assert.ok(
      severed.data.path.some((p, i) => {
        if (p[0] !== 'L' || p[1] !== x + w / 2) return false;
        const prev = severed.data.path[i - 1];
        return Number(prev.at(-1)) <= y && p[2] >= y + h;
      }),
    );
    separate([
      cuts[0].bounds,
      s.items.find((i) => i.kind === 'annotationPill')!.bounds,
      ...frames.map((i) => i.bounds),
    ]);
  }
});

test('hyperedge contours include exactly their members, with separate leader tabs', () => {
  const edges = [
    { id: 'all', members: ['A', 'B', 'C', 'D'] },
    { id: 'gap', label: 'Nonadjacent pair', members: ['A', 'C'] },
    { id: 'directed', tail: ['A', 'B'], head: ['C'] },
    { id: 'singleton', members: ['B'] },
  ];
  const s = clean(hypergraph({ vertices: ['A', 'B', 'C', 'D', 'E'], edges }));
  const frames = s.items.filter((i) => i.kind === 'nodeFrame');
  const hulls = s.items.filter((i) => i.kind === 'contourHull');
  const tabs = s.items.filter((i) => i.kind === 'annotationPill');
  assert.equal(frames.length, 5);
  assert.equal(hulls.length, edges.length);
  assert.equal(tabs.length, edges.length);
  assert.equal(new Set(hulls.map((i) => i.role)).size, 2);
  for (const e of edges) {
    const h = hulls.find((i) => i.hit?.edgeId === e.id)!;
    assert.ok(h.data.fill === 'tint' || h.data.fill === 'hatch');
    assert.equal(h.data.path.at(-1)![0], 'Z');
    assert.ok(h.data.path.some((p) => p[0] === 'Q'));
    assert.ok(tabs.find((t) => t.hit?.edgeId === e.id)?.data.leader);
    const members = e.members ?? [...e.tail!, ...e.head!];
    for (const f of frames) {
      // The scan line through the vertex centers intersects only the straight walls.
      const [l, t, w, height] = f.bounds,
        x = l + w / 2,
        y = t + height / 2;
      let crossings = 0;
      for (const [i, p] of h.data.path.entries()) {
        if (p[0] !== 'L' && p[0] !== 'Z') continue;
        const end = p[0] === 'Z' ? h.data.path[0] : p;
        if (Number(end[1]) <= x) continue;
        const prev = h.data.path[i - 1];
        const before = Number(prev.at(-1)) > y;
        if (before !== Number(end[2]) > y) crossings++;
      }
      assert.equal(crossings % 2 === 1, members.includes(f.hit!.nodeId!), e.id + ' and ' + f.hit!.nodeId);
    }
  }
  separate([...frames.map((f) => f.bounds), ...tabs.map((i) => runBox(i.data.label, 5))]);
  assert.throws(
    () => compileTopologyScene(hypergraph({ vertices: ['A'], edges: [{ members: ['B'] }] })),
    /Unknown vertex/,
  );
});

test('wires terminate on the selected sockets, with trace separate from the wire label', () => {
  const memory = { name: 'mem', type: 'State' };
  const s = clean(
    wiringDiagram({
      boxes: [{ id: 'store', inputs: [memory], outputs: [{ name: 'out', type: 'Text' }, memory] }],
      wires: [{ from: 'store.mem', to: 'store.mem', trace: true, label: 'save' }],
    }),
  );
  const [left, right] = s.items.filter((i) => i.kind === 'portRow');
  assert.equal(left.data.side, 'in');
  assert.equal(right.data.side, 'out');
  assert.equal(left.data.pins[0].name.align, 'start');
  assert.equal(right.data.pins[1].name.align, 'end');
  assert.equal(right.data.pins[1].name.text, 'mem State');
  const wire = s.items.find((i) => i.kind === 'connector')!;
  assert.equal(wire.data.line, 'dashed');
  assert.deepEqual(wire.data.path[0].slice(1), right.data.pins[1].at);
  assert.deepEqual(wire.data.path.at(-1)?.slice(-2), left.data.pins[0].at);
  const pills = s.items.filter((i) => i.kind === 'annotationPill');
  assert.deepEqual(pills.map((i) => i.data.label.text).sort(), ['save', 'trace']);
  separate([left.bounds, right.bounds, ...pills.map((i) => i.bounds)]);
});

test('sequence self calls, replies and long messages clear actors and lifelines', () => {
  const s = clean({
    type: 'sequence',
    nodes: ['A', 'B', 'C'],
    edges: [
      { from: 'A', to: 'C', label: 'Request across a third lifeline' },
      { from: 'C', to: 'C', label: 'Prepare' },
      { from: 'C', to: 'A', label: 'Reply', attrs: { arrow: '-->>' } },
    ],
  });
  const lines = s.items.filter((i) => i.kind === 'connector');
  assert.equal(lines.length, 6);
  assert.ok(lines.slice(0, 3).every((i) => i.data.line === 'dashed' && i.data.end === 'none'));
  assert.equal(lines[5].data.line, 'dashed');
  const messages = s.items.filter((i) => i.kind === 'annotationPill');
  assert.equal(messages.length, 3);
  separate([
    ...s.items.filter((i) => i.kind === 'nodeFrame').map((i) => i.bounds),
    ...messages.map((i) => i.bounds),
  ]);
  for (const m of messages) for (const c of lines) assert.ok(!overlap(m.bounds, c.bounds));
});

test('tree extra edges bypass the rank calculation and use curved return paths', () => {
  const s = clean(
    tree({
      root: { id: 'root', children: [{ id: 'a' }, { id: 'b' }] },
      extraEdges: [
        { from: 'a', to: 'root', kind: 'back', label: 'retry' },
        { from: 'a', to: 'b', kind: 'cross', label: 'shared' },
      ],
    }),
  );
  const [root, a, b] = s.items.filter((i) => i.kind === 'nodeFrame');
  assert.ok(a.bounds[1] > root.bounds[1]);
  assert.equal(a.bounds[1], b.bounds[1]);
  const returns = s.items.filter((i) => i.kind === 'connector').filter((i) => i.role === 'return');
  assert.equal(returns.length, 2);
  for (const e of returns) {
    assert.equal(e.data.line, 'dashed');
    assert.ok(e.data.path.some((p) => p[0] === 'Q' || p[0] === 'C'));
  }
  const labels = s.items.filter((i) => i.kind === 'annotationPill');
  assert.deepEqual(
    labels.map((i) => i.data.label.text),
    ['retry', 'shared'],
  );
  separate([root.bounds, a.bounds, b.bounds, ...labels.map((i) => i.bounds)]);
});

test('unequal ranks share a centerline and leave room for parallel labels and loops', () => {
  for (const type of ['flowchart', 'stateDiagram']) {
    const s = clean({
      type,
      nodes: ['a', { id: 'b', label: 'A longer branch' }, 'c', 'd'],
      edges: [
        { from: 'a', to: 'b', label: 'First path' },
        { from: 'a', to: 'b', label: 'Second path' },
        { from: 'a', to: 'c', label: 'Right branch' },
        { from: 'c', to: 'd' },
        { from: 'b', to: 'd' },
        { from: 'd', to: 'd', label: 'Wait' },
        { from: 'd', to: 'a', label: 'Repeat' },
      ],
    });
    const [a, b, c, d] = s.items.filter((i) => i.kind === 'nodeFrame').map((i) => i.bounds);
    const axis = (b[0] + c[0] + c[2]) / 2;
    assert.ok(a[1] < b[1] && b[1] === c[1] && c[1] < d[1]);
    for (const f of [a, d]) assert.equal(f[0] + f[2] / 2, axis);
    const labels = s.items.filter((i) => i.kind === 'annotationPill');
    assert.equal(labels.length, 5);
    separate([a, b, c, d, ...labels.map((i) => i.bounds)]);
  }
});

test('repeated Kanban IDs keep independent positions and source picks', () => {
  const nodes = [
    { id: 'docs', label: 'Write' },
    { id: 'docs', label: 'Review' },
  ];
  const s = clean({ type: 'kanban', nodes, edges: [] });
  const cards = s.items.filter((i) => i.kind === 'nodeFrame');
  assert.deepEqual(
    cards.map((i) => i.data.heading?.text),
    ['Write', 'Review'],
  );
  assert.ok(cards.every((i) => i.hit?.nodeId === 'docs'));
  separate(cards.map((i) => i.bounds));
  assert.throws(() => compileTopologyScene(graph({ nodes, edges: [] })), /Duplicate node/);
});

test('outer routes clear the labels of shorter loops and longer returns', () => {
  const s = clean(
    graph({
      nodes: ['a', 'b', 'c', 'd'],
      edges: [
        ['a', 'b'],
        ['b', 'c'],
        ['c', 'd'],
        { id: 'restart', from: 'd', to: 'a', label: 'Restart' },
        { id: 'again', from: 'b', to: 'b', label: 'Wait' },
        { id: 'next', from: 'a', to: 'd', label: 'Skip' },
        { id: 'undo', from: 'c', to: 'b', label: 'Undo' },
      ],
    }),
  );
  const pills = s.items.filter((i) => i.kind === 'annotationPill');
  assert.equal(pills.length, 4);
  for (const wire of s.items.filter((i) => i.kind === 'connector')) {
    for (const [i, seg] of wire.data.path.entries()) {
      if (seg[0] !== 'L') continue;
      const prev = wire.data.path[i - 1];
      const x = Number(prev.at(-2)),
        y = Number(prev.at(-1));
      const line: Box = [
        Math.min(x, seg[1]) - 1,
        Math.min(y, seg[2]) - 1,
        Math.abs(x - seg[1]) + 2,
        Math.abs(y - seg[2]) + 2,
      ];
      for (const label of pills)
        if (label.hit?.edgeId !== wire.hit?.edgeId) assert.ok(!overlap(line, label.bounds));
    }
  }
});
