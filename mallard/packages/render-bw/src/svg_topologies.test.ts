import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as core from '@mallard/core';
import { hasZeroChroma } from './chroma.ts';
import { renderSvg } from './svg_topologies.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

function assertOfflineSvg(svg: string, label: string): void {
  assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'), `${label}: valid SVG wrapper`);
  assert.ok(!/<script/i.test(svg), `${label}: no script`);
  assert.ok(!/(?:href|src)\s*=\s*["'](?:https?:)?\/\//i.test(svg), `${label}: no external link`);
  assert.ok(!/@import|url\(\s*["']?https?:/i.test(svg), `${label}: no external CSS url`);
  assert.equal(hasZeroChroma(svg), true, `${label}: strict chroma = 0`);
}

test('renderSvg covers all 7 topology families, MatrixIR, GraphIR, and OpaqueIR deterministically in light & dark polarity', () => {
  const c = core;
  const h1 = sha('leaf1');
  const h2 = sha('leaf2');
  const rootH = sha(h1 + h2);

  const cases: Record<string, any> = {
    treeBack: c.tree({
      root: { id: 'root', children: [{ id: 'leaf' }] },
      extraEdges: [{ kind: 'back', from: 'leaf', to: 'root', label: 'retry' }],
    }),
    sequence: { type: 'sequence', nodes: ['A', 'B'], edges: [{ from: 'A', to: 'B', label: 'Request' }] },
    flowchart: { type: 'flowchart', nodes: ['A', 'B'], edges: [{ from: 'A', to: 'B', label: 'continue' }] },
    stateDiagram: {
      type: 'stateDiagram',
      nodes: ['A', 'B'],
      edges: [
        { from: 'A', to: 'B' },
        { from: 'B', to: 'A' },
      ],
    },
    treeOrdered: c.tree({
      mode: 'spanning',
      root: {
        id: 'root',
        label: '根 Plan',
        children: [
          { id: 'a', label: 'A', attrs: { collapsed: true }, children: [{ id: 'a1' }] },
          { id: 'b', label: 'B' },
        ],
      },
      extraEdges: [
        { kind: 'back', from: 'a1', to: 'root', label: 'loop' },
        { kind: 'cross', from: 'a1', to: 'b', label: 'shared' },
        { kind: 'forward', from: 'root', to: 'a1', label: 'jump' },
      ],
    }),
    treeMerkleForest: c.tree({
      mode: 'merkle',
      forest: true,
      root: [
        {
          id: 'm0',
          attrs: { digest: `sha256:${rootH}`, verified: true },
          children: [
            { id: 'm1', attrs: { digest: `sha256:${h1}`, verified: true } },
            { id: 'm2', attrs: { digest: `sha256:${h2}`, verified: false } },
          ],
        },
        { id: 'm3', attrs: { terminal: true, height: 0.42 } },
      ],
    }),
    behaviorTree: c.behaviorTree({
      id: 'root',
      kind: 'seq',
      status: 'running',
      children: [
        {
          id: 'p',
          kind: 'parallel',
          m: 2,
          n: 3,
          children: [
            { id: 'c1', kind: 'cond', status: 'success' },
            { id: 'c2', kind: 'act', status: 'failure' },
            { id: 'c3', kind: 'act', status: 'idle' },
          ],
        },
        {
          id: 'gate',
          kind: 'humanGate',
          label: 'Owner Approval',
          status: 'blocked_human',
          children: [{ id: 'ship', kind: 'act', status: 'idle' }],
        },
      ],
    }),
    searchTree: c.searchTree({
      mode: 'mcts',
      collapsePruned: true,
      highlightPrincipalVariation: true,
      root: {
        id: 's0',
        N: 100,
        V: 0.65,
        status: 'active',
        children: [
          { id: 's1', N: 70, V: 0.85, P: 0.6, ucb: 1.24, pv: true, status: 'verified' },
          {
            id: 's2',
            N: 30,
            V: 0.2,
            P: 0.4,
            status: 'pruned',
            children: [{ id: 's2a', N: 5, V: 0.1, status: 'pruned' }],
          },
        ],
      },
    }),
    matrixDsm: c.matrix({
      kind: 'dsm',
      rows: ['spec', 'core', 'ui'],
      values: [
        [0, 1, 0],
        [0, 0, 1],
        [0.5, 0, 0],
      ],
    }),
    dagCausal: c.dag({
      mode: 'causal',
      nodes: [
        { id: 'Z', label: 'Age' },
        { id: 'X', label: 'Treat' },
        { id: 'Y', label: 'Out' },
        { id: 'U', label: 'Latent', attrs: { latent: true } },
      ],
      edges: [
        { from: 'Z', to: 'X' },
        { from: 'Z', to: 'Y' },
        { from: 'X', to: 'Y' },
        { from: 'U', to: 'Y', attrs: { confounder: true } },
      ],
      interventions: [{ variable: 'X', value: 1 }],
    }),
    hypergraphDirected: c.hypergraph({
      mode: 'directed',
      vertices: ['A', 'B', 'C'],
      edges: [{ id: 'e1', tail: ['A', 'B'], head: ['C'], label: 'Synth' }],
    }),
    hypergraphFactor: c.hypergraph({
      mode: 'factorGraph',
      vertices: [
        { id: 'x1', attrs: { kind: 'variable' } },
        { id: 'f1', label: 'f(x1)', attrs: { kind: 'factor' } },
      ],
      edges: [{ id: 'e1', members: ['x1', 'f1'] }],
    }),
    petriNet: c.petriNet({
      places: [
        { id: 'p1', tokens: 2 },
        { id: 'p2', tokens: 6 },
        { id: 'lock', tokens: 1 },
      ],
      transitions: [
        { id: 't1', label: 'Approve', gate: 'human' },
        { id: 't2', label: 'Run' },
      ],
      arcs: [
        { from: 'p1', to: 't1', weight: 2 },
        { from: 't1', to: 'p2' },
        { from: 'lock', to: 't2', inhibitor: true },
        { from: 'p2', to: 't2' },
      ],
    }),
    wiringDiagram: c.wiringDiagram({
      boxes: [
        {
          id: 'planner',
          inputs: [{ name: 'prompt', type: 'Text' }],
          outputs: [
            { name: 'plan', type: 'Plan' },
            { name: 'mem', type: 'State' },
          ],
        },
        {
          id: 'exec',
          inputs: [
            { name: 'plan', type: 'Plan' },
            { name: 'mem', type: 'State' },
          ],
          outputs: [{ name: 'res', type: 'Report' }],
        },
      ],
      wires: [
        { from: 'planner.plan', to: 'exec.plan' },
        { from: 'planner.mem', to: 'exec.mem', trace: true, label: 'feedback' },
      ],
    }),
    graph: c.graph({
      nodes: ['a', 'b'],
      edges: [{ from: 'a', to: 'b', label: 'e1' }],
    }),
    opaque: { type: 'opaque', keyword: 'zenuml', source: 'zenuml\n  A -> B: ping' },
  };

  for (const [name, ir] of Object.entries(cases)) {
    const light1 = renderSvg(ir, { polarity: 'light' });
    const light2 = renderSvg(ir, { polarity: 'light' });
    const dark = renderSvg(ir, { polarity: 'dark' });
    assertOfflineSvg(light1, `${name}:light`);
    assertOfflineSvg(dark, `${name}:dark`);
    for (const svg of [light1, dark]) {
      assert.doesNotMatch(
        svg,
        /mallard-inhibitor|\[HUMAN\]|\[PV\]|\[PRUNED|\[\+\]|\[TRACE\]|\[latent\]|\[back\]| · do\(|>[←→] /,
      );
      for (const [, r, g, b] of svg.matchAll(/(?:stroke|fill)="#(..)(..)(..)"/g))
        assert.ok(r === g && g === b, name + ' must use only neutral paint');
    }
    assert.equal(sha(light1), sha(light2), `${name}: deterministic SHA-256`);
    assert.notEqual(light1, dark, `${name}: polarity differs`);
  }

  // Each chip and heading has its own measured text run.
  assert.match(renderSvg(cases.behaviorTree), />Human approval<\/text>/);
  assert.match(renderSvg(cases.searchTree), />PV<\/text>/);
  assert.match(renderSvg(cases.searchTree), />pruned<\/text>/);
  assert.match(renderSvg(cases.searchTree), />1 hidden<\/text>/);
  assert.ok(renderSvg(cases.matrixDsm).includes('[CYCLE]'));
  assert.match(renderSvg(cases.petriNet), /<ellipse [^>]*rx="6" ry="6" stroke="#[^"]+"/);
  assert.match(renderSvg(cases.petriNet), />Human<\/text>/);
  assert.match(renderSvg(cases.wiringDiagram), />trace<\/text>/);
  assert.match(renderSvg(cases.wiringDiagram), />feedback<\/text>/);
  assert.match(renderSvg(cases.dagCausal), /<ellipse [^>]*stroke-dasharray=/);
  assert.match(renderSvg(cases.dagCausal), />do\(X=1\)<\/text>/);
  assert.match(renderSvg(cases.treeBack), />retry<\/text>/);
});

test('renderSvg escapes XML special characters safely', () => {
  const ir = core.graph({
    nodes: [{ id: 'n1', label: '<script> & "quote"' }],
    edges: [],
  });
  const svg = renderSvg(ir);
  assertOfflineSvg(svg, 'escaped');
  assert.ok(svg.includes('&lt;script&gt; &amp; &quot;quote&quot;'));
});
