import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAdjacencyMatrix, validate } from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import { diagramIds, parse, serialize } from './index.ts';

test('diagramIds exports all 6 architecture-systems upstream identifiers', () => {
  assert.deepEqual([...diagramIds], [
    'architecture',
    'c4',
    'block',
    'packet',
    'requirement',
    'wardley-beta',
  ]);
});

test('architecture-beta parses nested groups, services, junctions, port edges, and rejects semantic errors', () => {
  const src = [
    '---',
    'title: Cloud Edge',
    'mallard:',
    '  view: split',
    '---',
    '%%{init: {"architecture": {"padding": 20}}}%%',
    'architecture-beta',
    '  accTitle: Edge Topology',
    '  accDescr: Nested group topology',
    '  group root(cloud)[Root]',
    '  group sub(logos:aws-vpc)[Subnet] in root',
    '  service api(server)[API] in sub',
    '  service db"DB"[Store] in sub',
    '  junction junc in root',
    '  api:R -[HTTPS]-> L:db',
    '  api{group}:B <-- T:junc{group}',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'architecture');
  if (res.ir.type !== 'architecture') return;

  assert.equal(res.ir.groups.length, 2);
  assert.equal(res.ir.services.length, 2);
  assert.equal(res.ir.services[1].iconText, '"DB"');
  assert.equal(res.ir.junctions.length, 1);
  assert.equal(res.ir.archEdges.length, 2);
  assert.equal(res.ir.archEdges[0].title, 'HTTPS');
  assert.equal(res.ir.archEdges[1].lhsGroup, true);
  assert.deepEqual(validate(res.ir), []);
  assert.ok(toAdjacencyMatrix(res.ir).rows.includes('api'));

  const s1 = serialize(res.ir);
  assert.equal(decodeFence(s1).mallard?.view, 'split');
  assert.equal(serialize(parse(s1).ir), s1);

  res.ir.services[0].title = 'Gateway';
  assert.match(serialize(res.ir), /\[Gateway\]/);

  for (const bad of [
    'architecture\n',
    'architecture-beta\n  service db(database)[DB] in missing\n',
    'architecture-beta\n  group g1\n  service a in g1\n  service b in g1\n  a{group}:R -- L:b{group}\n',
    'architecture-beta\n  group g1\n  group g2\n  g1:R -- L:g2\n',
  ]) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for:\n${bad}`);
    assert.ok(errs.every((d) => d.line >= 1 && d.column >= 1));
  }
});

test('c4 handles all 5 C4 types, boundaries, elements, relationships, styles, and rejects invalid braces', () => {
  const src = [
    'C4Deployment',
    '  accTitle: Prod Deployment',
    '  accDescription Deployment topology',
    '  title Live Environment',
    '  Deployment_Node(edge, "Edge Cluster", "k8s")',
    '  {',
    '    ContainerDb(pg, "Primary DB", "PostgreSQL", "Stores state", $tags="core")',
    '    Node_R(worker, "Worker", "VM") {',
    '      ComponentQueue_Ext(q, "Jobs", "AMQP")',
    '    }',
    '  }',
    '  Person_Ext(u, "Operator", "Admin")',
    '  BiRel(u, pg, "Queries", "TLS")',
    '  Rel_Back(pg, q, "Consumes")',
    '  UpdateElementStyle(u, $fontColor="black", $bgColor="lightgrey", $borderColor="grey")',
    '  UpdateRelStyle(u, pg, $textColor="black", $lineColor="grey", $offsetY="-20")',
    '  UpdateLayoutConfig($c4ShapeInRow="3", $c4BoundaryInRow="1")',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'c4');
  if (res.ir.type !== 'c4') return;

  assert.equal(res.ir.c4Type, 'C4Deployment');
  assert.equal(res.ir.boundaries.length, 2);
  assert.equal(res.ir.elements.length, 3);
  assert.equal(res.ir.rels.length, 2);
  assert.equal(res.ir.styleUpdates.length, 2);
  assert.deepEqual(validate(res.ir), []);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  for (const hdr of ['C4Context', 'C4Container', 'C4Component', 'C4Dynamic'] as const) {
    const r = parse(`${hdr}\n  Person(a, "A")\n  System(b, "B")\n  RelIndex(1, a, b, "Calls")\n`);
    assert.deepEqual(r.diagnostics, []);
    assert.equal(r.ir.type === 'c4' && r.ir.c4Type, hdr);
  }

  const unclosed = parse('C4Context\n  System_Boundary(b1, "B1") {\n    System(s1, "S1")\n');
  assert.ok(unclosed.diagnostics.some((d) => d.severity === 'error' && d.line === 2));

  const strayClose = parse('C4Context\n  }\n');
  assert.ok(strayClose.diagnostics.some((d) => d.severity === 'error' && d.line === 2));
});

test('block handles columns, spans, nested blocks, shapes, edges, styles, and rejects invalid structure', () => {
  const src = [
    'block-beta',
    '  columns 3',
    '  a:2 b["Square"]',
    '  block:grp:2',
    '    columns 2',
    '    c(("Circle")) d<["Go"]>(right, down)',
    '  end',
    '  space:1',
    '  grp -- "flow" --> b',
    '  classDef neutral fill:#333,stroke:#000',
    '  class b neutral',
    '  style b fill:#fff,stroke:#999',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'block');
  if (res.ir.type !== 'block') return;

  assert.equal(res.ir.columns, 3);
  assert.equal(res.ir.blocks.length, 4);
  assert.equal(res.ir.blockEdges.length, 1);
  assert.deepEqual(validate(res.ir), []);
  assert.ok(toAdjacencyMatrix(res.ir).rows.includes('grp'));

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  for (const bad of [
    'block\n  block:open\n    a\n',
    'block\n  end\n',
    'block\n  style Missing fill:#000\n',
    'block\n  accTitle: Unsupported in block\n  a\n',
  ]) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for:\n${bad}`);
  }
});
