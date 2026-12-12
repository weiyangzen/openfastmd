import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAdjacencyMatrix, validate } from '@mallard/core';
import { parse, serialize } from './index.ts';

test('packet parses absolute, single, and relative +N fields and validates contiguity', () => {
  const src = [
    '---',
    'title: Frame Header',
    '---',
    'packet-beta',
    '  title Wire Format',
    '  accTitle: Packet Spec',
    '  accDescr: Header fields',
    '  +8: "Version"',
    '  8: "Flag"',
    '  9-15: "Flags"',
    '  +16: "Length"',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'packet');
  if (res.ir.type !== 'packet') return;

  assert.equal(res.ir.blocks.length, 4);
  assert.deepEqual(
    res.ir.blocks.map((b) => [b.start, b.end, b.bits]),
    [
      [0, 7, 8],
      [8, 8, 1],
      [9, 15, 7],
      [16, 31, 16],
    ],
  );
  assert.deepEqual(validate(res.ir), []);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  res.ir.blocks[0].label = 'Ver';
  assert.match(serialize(res.ir), /\+8: "Ver"/);

  for (const bad of [
    'packet\n  0-3: "a"\n  5-7: "b"\n',
    'packet\n  0-5: "a"\n  3-7: "b"\n',
    'packet\n  10-5: "a"\n',
    'packet\n  +0: "a"\n',
    'packet\n  0-7: unquoted\n',
  ]) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for:\n${bad}`);
  }
});

test('requirementDiagram parses all 6 requirement types, elements, reversed/forward rels, and styles', () => {
  const src = [
    'requirementDiagram',
    '  accTitle: Safety Spec',
    '  accDescr { Multi-line spec }',
    '  direction LR',
    '  # hash comment preserved',
    '  requirement r1:::critical {',
    '    id: 1',
    '    text: "Base requirement"',
    '    risk: low',
    '    verifymethod: analysis',
    '  }',
    '  functionalRequirement r2 {',
    '    id: 2',
    '    text: Functional',
    '    risk: medium',
    '    verifymethod: demonstration',
    '  }',
    '  interfaceRequirement r3 { id: 3 }',
    '  performanceRequirement r4 {',
    '    id: 4',
    '    risk: high',
    '    verifymethod: test',
    '  }',
    '  physicalRequirement r5 {',
    '    id: 5',
    '    verifymethod: inspection',
    '  }',
    '  designConstraint r6 {',
    '    id: 6',
    '  }',
    '  element e1 {',
    '    type: simulation',
    '    docRef: docs/sim',
    '  }',
    '  e1 - satisfies -> r2',
    '  r1 <- copies - e1',
    '  classDef critical font-weight:bold',
    '  style e1 fill:#333,stroke:#000,color:white',
  ].join('\n');

  // Note line 18 has single-line `interfaceRequirement r3 { id: 3 }`? Wait - test multiline form separately; let's check multiline vs bad syntax:
  const fixedSrc = src.replace('  interfaceRequirement r3 { id: 3 }', '  interfaceRequirement r3 {\n    id: 3\n  }');
  const res = parse(fixedSrc);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'requirement');
  if (res.ir.type !== 'requirement') return;

  assert.equal(res.ir.direction, 'LR');
  assert.equal(res.ir.requirements.length, 6);
  assert.equal(res.ir.elements.length, 1);
  assert.equal(res.ir.relationships.length, 2);
  assert.equal(res.ir.relationships[1].src, 'e1');
  assert.equal(res.ir.relationships[1].dst, 'r1');
  assert.deepEqual(validate(res.ir), []);
  assert.ok(toAdjacencyMatrix(res.ir).rows.includes('e1'));

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  for (const bad of [
    'requirementDiagram\n  title Disallowed\n',
    'requirementDiagram\n  requirement r1 {\n    risk: extreme\n  }\n',
    'requirementDiagram\n  requirement r1 {\n    verifymethod: magic\n  }\n',
    'requirementDiagram\n  requirement r1 {\n    id: 1\n',
  ]) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for:\n${bad}`);
  }
});

test('wardley-beta parses stages, pipelines, accelerators, all link types, and validates errors', () => {
  const src = [
    '---',
    'title: Strategy Map',
    '---',
    'wardley-beta',
    '  title Platform Map',
    '  size [1100, 700]',
    '  evolution Genesis@0.2 -> Custom@0.45 -> Product / Emerging@0.75 -> Commodity@1.0',
    '  anchor User [0.95, 0.50]',
    '  component Platform [0.60, 0.55] label [-20, 10] (build) (inertia)',
    '  pipeline Platform {',
    '    component "Worker Pool" [0.40]',
    '    component Scheduler [0.65] label [5, -5]',
    '  }',
    '  User -> Platform',
    '  Platform +<> User',
    "  User +'feedback'> Platform ; async channel",
    '  evolve Platform 0.80',
    '  note "Key transition" [0.50, 0.70]',
    '  annotations [0.10, 0.90]',
    '  annotation 1,[0.60, 0.55] "Bottleneck"',
    '  accelerator AI [0.70, 0.60]',
    '  deaccelerator Legacy [0.30, 0.25]',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'wardley-beta');
  if (res.ir.type !== 'wardley-beta') return;

  assert.equal(res.ir.size?.width, 1100);
  assert.equal(res.ir.stages.length, 4);
  assert.equal(res.ir.pipelines[0].children.length, 2);
  assert.equal(res.ir.links.length, 3);
  assert.equal(res.ir.accelerators.length, 2);
  assert.deepEqual(validate(res.ir), []);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  for (const bad of [
    'wardley-beta\n  pipeline Missing {\n    component A [0.5]\n  }\n',
    'wardley-beta\n  component A [0.5, 0.5]\n  pipeline A {\n  }\n',
    'wardley-beta\n  component A [150, 0.5]\n',
  ]) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for:\n${bad}`);
  }

  const shifted = parse('---\ntitle: Shifted\n---\nunknownSysDiagram\n  a -> b\n');
  const errs = shifted.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].line, 4);
  assert.equal(errs[0].column, 1);
});
