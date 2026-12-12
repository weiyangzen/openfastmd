import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reorder, toAdjacencyMatrix, validate } from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import { parse, serialize } from './index.ts';

test('graph-family IR integrates with @mallard/core toAdjacencyMatrix, validate, and topological reorder', () => {
  const src = [
    'flowchart LR',
    '  n0 e1@--> n1',
    '  n1 e2@--> n2',
    '  n2 e3@--> n0',
    '  n2 e4@--> n3',
  ].join('\n');

  const parsed = parse(src);
  assert.deepEqual(parsed.diagnostics, []);
  assert.deepEqual(validate(parsed.ir), []);

  const matrix = toAdjacencyMatrix(parsed.ir);
  assert.deepEqual(matrix.rows, ['n0', 'n1', 'n2', 'n3']);
  assert.deepEqual(matrix.edgeIds?.[0][1], ['e1']);
  assert.deepEqual(matrix.edgeIds?.[1][2], ['e2']);
  assert.deepEqual(matrix.edgeIds?.[2][0], ['e3']);
  assert.deepEqual(matrix.edgeIds?.[2][3], ['e4']);

  const reordered = reorder({ ...matrix, kind: 'dsm' }, 'topological');
  assert.equal(reordered.feedback.length, 1);

  for (const [sample, expectedCount] of [
    ['stateDiagram-v2\n  Idle --> Running\n  Running --> Done\n', 3],
    ['classDiagram\n  Animal <|-- Duck\n', 2],
    ['erDiagram\n  USER ||--o{ SESSION : owns\n', 2],
  ] as const) {
    const r = parse(sample);
    assert.deepEqual(r.diagnostics, []);
    assert.deepEqual(validate(r.ir), []);
    const m = toAdjacencyMatrix(r.ir);
    assert.equal(m.rows.length, expectedCount);
  }
});

test('graph-family preserves YAML frontmatter config.layout and mallard header across edits', () => {
  const src = [
    '---',
    'title: Architecture Spec',
    'config:',
    '  layout: elk',
    'mallard:',
    '  view: split',
    '  canvas:',
    '    nodes: { a: [10, 20], b: [100, 20] }',
    '---',
    'flowchart LR',
    '  a[Node A] --> b[Node B]',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics, []);
  assert.equal(res.ir.envelope.frontmatter?.title, 'Architecture Spec');
  assert.equal(res.ir.envelope.frontmatter?.config?.layout, 'elk');
  assert.equal(res.ir.envelope.mallard?.view, 'split');

  // Mutate only the mallard namespace on the IR and verify frontmatter preservation
  res.ir.envelope = {
    ...res.ir.envelope,
    mallard: {
      ...(res.ir.envelope.mallard ?? {}),
      view: 'canvas',
    },
  };
  const out = serialize(res.ir);
  const redecoded = decodeFence(out);
  assert.equal(redecoded.frontmatter?.title, 'Architecture Spec');
  assert.equal(redecoded.frontmatter?.config?.layout, 'elk');
  assert.equal(redecoded.mallard?.view, 'canvas');
  assert.deepEqual(redecoded.mallard?.canvas?.nodes, { a: [10, 20], b: [100, 20] });
  assert.equal(serialize(parse(out).ir), out);
});

test('diagnostics shift line numbers accurately past YAML frontmatter', () => {
  const src = [
    '---',
    'title: Broken',
    'config:',
    '  layout: elk',
    '---',
    'flowchart TB',
    '  A@{ shape: bad_shape_name }',
  ].join('\n');

  const res = parse(src);
  const errs = res.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].line, 7);
  assert.ok(errs[0].column >= 1);
});
