import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { TOPOLOGY_ERROR_CODES } from '@mallard/spec';
import {
  behaviorTree,
  dag,
  graph,
  hypergraph,
  matrix,
  petriNet,
  searchTree,
  tree,
  validate,
  wiringDiagram,
} from './index.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const codes = (ir: any) => validate(ir).filter((d) => d.severity === 'error').map((d) => d.code);

test('tree invariants: E_TREE_MULTIPLE_PARENTS, E_TREE_MULTIPLE_ROOTS, E_MERKLE_MISMATCH', () => {
  const twoParents = tree({
    root: {
      id: 'root',
      children: [
        { id: 'a', children: [{ id: 'shared' }] },
        { id: 'b', children: [{ id: 'shared' }] },
      ],
    },
  });
  assert.ok(codes(twoParents).includes('E_TREE_MULTIPLE_PARENTS'));

  const twoRoots = tree({
    forest: false,
    root: [{ id: 'r1' }, { id: 'r2' }],
  });
  assert.ok(codes(twoRoots).includes('E_TREE_MULTIPLE_ROOTS'));

  const validForest = tree({
    mode: 'dendrogram',
    root: [{ id: 'c1' }, { id: 'c2' }],
  });
  assert.deepEqual(codes(validForest), []);

  const hA = sha('a');
  const hB = sha('b');
  const validMerkle = tree({
    mode: 'merkle',
    root: {
      id: 'root',
      attrs: { digest: `sha256:${sha(hA + hB)}` },
      children: [
        { id: 'a', attrs: { digest: `sha256:${hA}` } },
        { id: 'b', attrs: { digest: `sha256:${hB}` } },
      ],
    },
  });
  assert.deepEqual(codes(validMerkle), []);

  const badMerkle = tree({
    mode: 'merkle',
    root: {
      id: 'root',
      attrs: { digest: `sha256:${sha(hA + hB)}` },
      children: [
        { id: 'a', attrs: { digest: `sha256:${hA}` } },
        { id: 'b', attrs: { digest: `sha256:${sha('evil')}` } },
      ],
    },
  });
  assert.ok(codes(badMerkle).includes('E_MERKLE_MISMATCH'));
});

test('behaviorTree invariants: E_BT_PARALLEL_THRESHOLD, E_BT_DECORATOR_ARITY, E_BT_EMPTY_CONTROL, E_BT_STATUS_INVALID', () => {
  const ok = behaviorTree({
    id: 'root',
    kind: 'seq',
    status: 'running',
    children: [
      {
        id: 'p',
        kind: 'parallel',
        m: 2,
        n: 2,
        children: [{ id: 'a', kind: 'act', status: 'success' }, { id: 'b', kind: 'cond', status: 'idle' }],
      },
      { id: 'g', kind: 'humanGate', status: 'blocked_human', children: [{ id: 'x', kind: 'act' }] },
    ],
  });
  assert.deepEqual(codes(ok), []);

  assert.ok(
    codes(
      behaviorTree({
        id: 'p',
        kind: 'parallel',
        m: 4,
        n: 3,
        children: [{ id: 'a', kind: 'act' }, { id: 'b', kind: 'act' }, { id: 'c', kind: 'act' }],
      }),
    ).includes('E_BT_PARALLEL_THRESHOLD'),
  );
  assert.ok(
    codes(
      behaviorTree({
        id: 'p',
        kind: 'parallel',
        m: 2,
        n: 3,
        children: [{ id: 'a', kind: 'act' }, { id: 'b', kind: 'act' }],
      }),
    ).includes('E_BT_PARALLEL_THRESHOLD'),
  );
  assert.ok(
    codes(
      behaviorTree({
        id: 'd',
        kind: 'retry',
        children: [{ id: 'a', kind: 'act' }, { id: 'b', kind: 'act' }],
      }),
    ).includes('E_BT_DECORATOR_ARITY'),
  );
  assert.ok(
    codes(behaviorTree({ id: 'fb', kind: 'fallback', children: [] })).includes('E_BT_EMPTY_CONTROL'),
  );
  assert.ok(
    codes(
      behaviorTree({ id: 'r', kind: 'seq', status: 'sleeping', children: [{ id: 'a', kind: 'act' }] }),
    ).includes('E_BT_STATUS_INVALID'),
  );
});

test('searchTree invariants: E_SEARCH_NEGATIVE_VISITS, E_SEARCH_PRIOR_RANGE, E_SEARCH_STATUS_INVALID', () => {
  const ok = searchTree({
    mode: 'mcts',
    root: { id: 's0', N: 0, P: 1, status: 'active', children: [{ id: 's1', N: 4, P: 0.5, status: 'verified' }] },
  });
  assert.deepEqual(codes(ok), []);

  assert.ok(
    codes(searchTree({ mode: 'mcts', root: { id: 's0', N: -1, status: 'active' } })).includes(
      'E_SEARCH_NEGATIVE_VISITS',
    ),
  );
  assert.ok(
    codes(searchTree({ mode: 'mcts', root: { id: 's0', P: 1.2, status: 'expanded' } })).includes(
      'E_SEARCH_PRIOR_RANGE',
    ),
  );
  assert.ok(
    codes(searchTree({ mode: 'mcts', root: { id: 's0', P: -0.1, status: 'pruned' } })).includes(
      'E_SEARCH_PRIOR_RANGE',
    ),
  );
  assert.ok(
    codes(searchTree({ mode: 'mcts', root: { id: 's0', status: 'dreaming' } })).includes(
      'E_SEARCH_STATUS_INVALID',
    ),
  );
});

test('matrix invariants: E_MATRIX_NOT_SQUARE, E_MATRIX_DIMENSION, E_ROW_STOCHASTIC, E_MATRIX_NOT_SYMMETRIC, E_MATRIX_UNKNOWN_AXIS', () => {
  assert.ok(
    codes(matrix({ kind: 'adjacency', rows: ['a', 'b'], cols: ['a', 'b', 'c'], values: [[0, 1, 0], [1, 0, 1]] })).includes(
      'E_MATRIX_NOT_SQUARE',
    ),
  );
  assert.ok(
    codes(matrix({ kind: 'dsm', rows: ['a', 'b', 'c'], values: [[0, 1, 0], [0, 0], [1, 0, 0]] })).includes(
      'E_MATRIX_DIMENSION',
    ),
  );
  assert.ok(
    codes(
      matrix({
        kind: 'transition',
        rows: ['a', 'b'],
        rowStochastic: true,
        values: [[0.5, 0.7], [0.4, 0.6]],
      }),
    ).includes('E_ROW_STOCHASTIC'),
  );
  assert.deepEqual(
    codes(
      matrix({
        kind: 'transition',
        rows: ['a', 'b'],
        rowStochastic: true,
        values: [[0.5, 0.5000005], [0.4, 0.6]],
      }),
    ),
    [],
  );
  assert.ok(
    codes(
      matrix({
        kind: 'adjacency',
        rows: ['a', 'b', 'c'],
        symmetric: true,
        values: [[0, 1, 0], [1, 0, 1], [0, 0, 0]],
      }),
    ).includes('E_MATRIX_NOT_SYMMETRIC'),
  );
  assert.ok(
    codes(
      matrix({
        kind: 'dsm',
        rows: ['spec', 'core'],
        values: [[0, 1], [0, 0]],
        sparse: [{ row: 'core', col: 'missing', value: 1 }],
      }),
    ).includes('E_MATRIX_UNKNOWN_AXIS'),
  );
});

test('dag invariants: E_DAG_CYCLE, E_HASSE_TRANSITIVE_EDGE, E_CAUSAL_UNKNOWN_INTERVENTION', () => {
  assert.ok(
    codes(dag({ nodes: ['a', 'b', 'c'], edges: [['a', 'b'], ['b', 'c'], ['c', 'a']] })).includes('E_DAG_CYCLE'),
  );
  assert.ok(
    codes(dag({ mode: 'hasse', nodes: ['a', 'b', 'c'], edges: [['a', 'b'], ['b', 'c'], ['a', 'c']] })).includes(
      'E_HASSE_TRANSITIVE_EDGE',
    ),
  );
  assert.deepEqual(
    codes(dag({ mode: 'lattice', nodes: ['bot', 'a', 'b', 'top'], edges: [['bot', 'a'], ['bot', 'b'], ['a', 'top'], ['b', 'top']] })),
    [],
  );
  assert.ok(
    codes(
      dag({
        mode: 'causal',
        nodes: ['X', 'Y'],
        edges: [['X', 'Y']],
        interventions: [{ variable: 'W', value: 1 }],
      }),
    ).includes('E_CAUSAL_UNKNOWN_INTERVENTION'),
  );
});

test('hypergraph, petriNet, wiringDiagram invariants + spans + manifest coverage', () => {
  assert.ok(
    codes(hypergraph({ vertices: ['a'], edges: [{ id: 'e1', members: [] }] })).includes('E_HYPEREDGE_EMPTY'),
  );
  assert.ok(
    codes(hypergraph({ vertices: ['a', 'b'], edges: [{ id: 'e1', members: ['a', 'ghost'] }] })).includes(
      'E_HYPEREDGE_UNKNOWN_VERTEX',
    ),
  );
  assert.ok(
    codes(
      hypergraph({
        mode: 'bipartite',
        vertices: ['a', 'b', 'c'],
        edges: [
          { id: 'e1', members: ['a', 'b'] },
          { id: 'e2', members: ['b', 'c'] },
          { id: 'e3', members: ['c', 'a'] },
        ],
      }),
    ).includes('E_BIPARTITE_COLORING'),
  );
  assert.deepEqual(
    codes(
      hypergraph({
        mode: 'bipartite',
        vertices: ['a', 'b', 'c', 'd'],
        edges: [
          { id: 'e1', members: ['a', 'b'] },
          { id: 'e2', members: ['b', 'c'] },
          { id: 'e3', members: ['c', 'd'] },
          { id: 'e4', members: ['d', 'a'] },
        ],
      }),
    ),
    [],
  );

  assert.ok(
    codes(
      petriNet({
        places: [{ id: 'p1' }, { id: 'p2' }],
        transitions: [{ id: 't1' }],
        arcs: [{ from: 'p1', to: 'p2' }],
      }),
    ).includes('E_PETRI_NOT_BIPARTITE'),
  );
  assert.ok(
    codes(
      petriNet({
        places: [{ id: 'p1' }],
        transitions: [{ id: 't1' }, { id: 't2' }],
        arcs: [{ from: 't1', to: 't2' }],
      }),
    ).includes('E_PETRI_NOT_BIPARTITE'),
  );
  assert.ok(
    codes(
      petriNet({
        places: [{ id: 'p1', tokens: -1 }],
        transitions: [{ id: 't1' }],
        arcs: [{ from: 'p1', to: 't1' }],
      }),
    ).includes('E_PETRI_NEGATIVE_TOKENS'),
  );

  assert.ok(
    codes(
      wiringDiagram({
        boxes: [
          { id: 'a', inputs: [], outputs: [{ name: 'out', type: 'Plan' }] },
          { id: 'b', inputs: [{ name: 'in', type: 'Report' }], outputs: [] },
        ],
        wires: [{ from: 'a.out', to: 'b.in' }],
      }),
    ).includes('E_PORT_TYPE_MISMATCH'),
  );
  assert.ok(
    codes(
      wiringDiagram({
        boxes: [
          { id: 'a', inputs: [], outputs: [{ name: 'out', type: 'Plan' }] },
          { id: 'b', inputs: [{ name: 'in', type: 'Plan' }], outputs: [] },
        ],
        wires: [{ from: 'a.missing', to: 'b.in' }],
      }),
    ).includes('E_PORT_UNKNOWN'),
  );
  // Self-trace on matching input/output port name works
  assert.deepEqual(
    codes(
      wiringDiagram({
        boxes: [
          {
            id: 'agent',
            inputs: [{ name: 'memory', type: 'State' }],
            outputs: [{ name: 'memory', type: 'State' }],
          },
        ],
        wires: [{ from: 'agent.memory', to: 'agent.memory', trace: true }],
      }),
    ),
    [],
  );

  // Builder IRs emit 0:0 diagnostics; source-spanned IR propagates 1-based line/column
  const noSpan = validate(
    dag({ nodes: ['a', 'b'], edges: [['a', 'b'], ['b', 'a']] }),
  );
  assert.equal(noSpan[0].line, 0);
  assert.equal(noSpan[0].column, 0);

  const withSpan = validate(
    dag({
      nodes: ['a', 'b'],
      edges: [
        { from: 'a', to: 'b', span: { start: { offset: 10, line: 4, column: 3 }, end: { offset: 16, line: 4, column: 9 } } },
        { from: 'b', to: 'a', span: { start: { offset: 20, line: 5, column: 3 }, end: { offset: 26, line: 5, column: 9 } } },
      ],
    }),
  );
  assert.equal(withSpan[0].code, 'E_DAG_CYCLE');
  assert.equal(withSpan[0].line, 5);
  assert.equal(withSpan[0].column, 3);

  // Non-topology graph IR returns zero topology invariant errors
  assert.deepEqual(validate(graph({ nodes: ['a', 'b'], edges: [['a', 'b'], ['b', 'a']] })), []);

  // Verify every topology error code from @mallard/spec is well-known
  assert.equal(Object.keys(TOPOLOGY_ERROR_CODES).length, 25);
});
