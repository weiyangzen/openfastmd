import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diagramIds, parse, serialize } from './index.ts';

test('diagramIds exports all 7 graph-family upstream identifiers', () => {
  assert.deepEqual([...diagramIds], [
    'flowchart',
    'flowchart-v2',
    'state',
    'stateDiagram',
    'class',
    'classDiagram',
    'er',
  ]);
});

test('flowchart parses and round-trips nested subgraphs, directions, shapes, edge ids, arrows, styles, and comments', () => {
  const src = [
    '%%{init: {"flowchart": {"curve": "linear"}}}%%',
    'flowchart LR',
    '  accTitle: Pipeline',
    '  accDescr: Nested stages with extended syntax',
    '  %% preserved top-level comment',
    '  subgraph outer [Outer Stage]',
    '    direction TB',
    '    subgraph inner [Inner Stage]',
    '      direction LR',
    '      plan[Draft Plan] e1@--> gate{Human Gate}',
    '    end',
    '    db@{ shape: cyl, label: "Artifact Store" }',
    '  end',
    '  e1@{ animate: true, curve: linear }',
    '  gate -->|approve| ship["`**Ship** _it_`"]',
    '  gate ~~~ db',
    '  ship --o archive((Archive))',
    '  archive --x fail[Fail]',
    '  plan o--o gate',
    '  plan x--x db',
    '  plan <--> archive',
    '  plan ----> ship',
    '  gate ====> archive',
    '  db -..-> ship',
    '  A & B --> C & D',
    '  classDef warn fill:#fff,stroke:#333,stroke-width:2px',
    '  class gate warn',
    '  ship:::warn',
    '  style archive stroke:#000',
    '  linkStyle 1 interpolate basis stroke:#555',
    '  click plan "https://example.com/plan" "Open plan" _blank',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'flowchart-v2');
  assert.equal(res.ir.keyword, 'flowchart');
  assert.equal(res.ir.direction, 'LR');
  assert.equal(res.ir.accTitle, 'Pipeline');
  assert.equal(res.ir.accDescr, 'Nested stages with extended syntax');
  assert.equal(res.ir.subgraphs.length, 2);

  const outer = res.ir.subgraphs.find((s) => s.id === 'outer');
  const inner = res.ir.subgraphs.find((s) => s.id === 'inner');
  assert.ok(outer && inner);
  assert.equal(outer.direction, 'TB');
  assert.equal(inner.direction, 'LR');
  assert.equal(inner.parentId, 'outer');
  assert.deepEqual(outer.childSubgraphIds, ['inner']);
  assert.ok(inner.nodeIds.includes('plan'));
  assert.ok(outer.nodeIds.includes('db'));

  const dbNode = res.ir.nodes.find((n) => n.id === 'db');
  assert.equal(dbNode?.shape, 'cyl');
  assert.equal(dbNode?.label, 'Artifact Store');

  const shipNode = res.ir.nodes.find((n) => n.id === 'ship');
  assert.equal(shipNode?.labelType, 'markdown');
  assert.equal(shipNode?.label, '**Ship** _it_');
  assert.ok(shipNode?.classes?.includes('warn'));

  const e1 = res.ir.edges.find((e) => e.id === 'e1');
  assert.ok(e1);
  assert.equal(e1.from, 'plan');
  assert.equal(e1.to, 'gate');
  assert.equal(e1.meta?.animate, true);
  assert.equal(e1.meta?.curve, 'linear');

  // `A & B --> C & D` expands to 4 directed edges
  const abcd = res.ir.edges.filter((e) => (e.from === 'A' || e.from === 'B') && (e.to === 'C' || e.to === 'D'));
  assert.equal(abcd.length, 4);

  const s1 = serialize(res.ir);
  assert.match(s1, /%% preserved top-level comment/);
  assert.match(s1, /%%\{init:/);
  assert.match(s1, /direction TB[\s\S]*direction LR/);
  assert.match(s1, /e1@-->/);
  assert.match(s1, /e1@\{/);
  assert.match(s1, /~~~/);
  assert.match(s1, /--o/);
  assert.match(s1, /--x/);
  assert.match(s1, /o--o/);
  assert.match(s1, /x--x/);
  assert.match(s1, /<-->/);
  assert.match(s1, /---->/);
  assert.match(s1, /====>/);
  assert.match(s1, /-\.\.->/);
  assert.match(s1, /A & B --> C & D/);
  assert.match(s1, /classDef warn/);
  assert.match(s1, /linkStyle 1 interpolate basis/);
  assert.match(s1, /click plan "https:\/\/example\.com\/plan" "Open plan" _blank/);

  // Byte-idempotent second round trip
  const s2 = serialize(parse(s1).ir);
  assert.equal(s2, s1);
});

test('flowchart graph keyword maps to dialect id flowchart and supports inline link labels', () => {
  const src = [
    'graph TD',
    '  A[Start] -- step one --> B(Middle)',
    '  B -. async .-> C((End))',
    '  C == done ==> D{Check}',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics, []);
  assert.equal(res.ir.type, 'flowchart');
  assert.equal(res.ir.keyword, 'graph');
  assert.equal(res.ir.edges[0].label, 'step one');
  assert.equal(res.ir.edges[1].label, 'async');
  assert.equal(res.ir.edges[2].label, 'done');

  const s1 = serialize(res.ir);
  assert.ok(s1.startsWith('graph TD\n'));
  assert.equal(serialize(parse(s1).ir), s1);
});

test('flowchart reflects programmatic node and edge edits on serialize', () => {
  const res = parse('flowchart LR\n  a[Before] --> b[Target]\n');
  res.ir.nodes[0].label = 'After Edit';
  res.ir.edges[0].label = 'updated';
  const out = serialize(res.ir);
  assert.match(out, /a\[After Edit\]/);
});

test('flowchart rejects invalid headers, unknown shapes, unquoted delimiters, and out-of-bounds linkStyle', () => {
  const invalidInputs = [
    'flowchart-link',
    'flowchartCode',
    'flowchart shapes',
    'flowchart-v2',
    'graph title',
    'flowchart TB\n  A@{ shape: nonexistent-shape }',
    'flowchart TB\n  A@{ shape: rect_left_inv_arrow }',
    'graph TD\n  A-->B\n  linkStyle 2 stroke-width:2px',
    'graph TD; A[This is a () in text];',
    'graph TD; A["This is a "()" in text"];',
    'graph\nX(- My Text (',
  ];

  for (const input of invalidInputs) {
    const res = parse(input);
    const errs = res.diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for: ${input}`);
    assert.ok(
      errs.some((d) => Number.isInteger(d.line) && d.line >= 1 && Number.isInteger(d.column) && d.column >= 1),
      `Expected valid 1-based line/column for: ${input}`,
    );
  }
});
