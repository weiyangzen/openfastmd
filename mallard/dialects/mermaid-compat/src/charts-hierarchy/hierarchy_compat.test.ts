import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAdjacencyMatrix, validate } from '@mallard/core';
import { UPSTREAM_DIAGRAM_IDS } from '@mallard/spec';
import {
  diagramIds as chartsIds,
  parse as parseCharts,
  serialize as serializeCharts,
  toTreeIR,
} from './index.ts';
import {
  diagramIds as compatIds,
  parse as parseCompat,
  serialize as serializeCompat,
} from '../index.ts';

test('treemap, mindmap, ishikawa, and treeView bridge cleanly to @mallard/core TreeIR', () => {
  const tm = parseCharts([
    'treemap-beta',
    '"Root"',
    '  "Leaf A": 10:::cls1',
    '  "Leaf B": 20',
    'classDef cls1 fill:#ffffff,stroke:#333333;',
  ].join('\n'));
  assert.deepEqual(tm.diagnostics.filter((d) => d.severity === 'error'), []);
  if (tm.ir.type === 'treemap') {
    assert.deepEqual(validate(toTreeIR(tm.ir)), []);
    assert.ok(toAdjacencyMatrix(toTreeIR(tm.ir)).rows.includes('Leaf A'));
  }
  assert.ok(parseCharts('treemap\nclass a b\n').diagnostics.some((d) => d.severity === 'error'));

  const mm = parseCharts([
    'mindmap',
    '  root((Core))',
    '    sq[Square]',
    '    ::icon(fa fa-star)',
    '    rnd(Rounded):::muted',
    '    bng))Bang((',
    '    cld)Cloud(',
    '    hex{{Hex}}',
  ].join('\n'));
  assert.deepEqual(mm.diagnostics.filter((d) => d.severity === 'error'), []);
  if (mm.ir.type === 'mindmap') {
    assert.equal(mm.ir.root?.shape, 'circle');
    assert.equal(mm.ir.root?.children.map((c) => c.shape).join(','), 'square,rounded,bang,cloud,hexagon');
    assert.deepEqual(validate(toTreeIR(mm.ir)), []);
  }
  assert.ok(parseCharts('mindmap\n  root1\n  root2\n').diagnostics.some((d) => d.severity === 'error'));

  const ish = parseCharts('ishikawa-beta\n  Defect\n  Machine\n    Wear\n  Method\n');
  assert.deepEqual(ish.diagnostics.filter((d) => d.severity === 'error'), []);
  if (ish.ir.type === 'ishikawa') {
    assert.equal(ish.ir.root?.children.length, 2);
    assert.deepEqual(validate(toTreeIR(ish.ir)), []);
    assert.equal(toAdjacencyMatrix(ish.ir).rows[0], 'Defect');
  }

  const ishInline = parseCharts('Ishikawa diagram');
  assert.deepEqual(ishInline.diagnostics.filter((d) => d.severity === 'error'), []);

  const tv = parseCharts('treeView-beta\n"docs"\n  "build"\n  "src"\n    "build"\n');
  assert.deepEqual(tv.diagnostics.filter((d) => d.severity === 'error'), []);
  if (tv.ir.type === 'treeView') {
    assert.deepEqual(validate(toTreeIR(tv.ir)), []);
    assert.equal(toAdjacencyMatrix(toTreeIR(tv.ir)).rows.length, 4);
  }
  assert.equal(serializeCharts(parseCharts('treeView-beta\n').ir), 'treeView-beta\n');
});

test('@mallard/mermaid-compat covers all 30 upstream ids, 6 forward aliases, and unknown passthrough', () => {
  assert.equal(chartsIds.length, 11);
  assert.equal(compatIds.length, 30);
  assert.deepEqual([...compatIds].sort(), [...UPSTREAM_DIAGRAM_IDS].sort());

  const aliasCases: Array<[string, string]> = [
    ['radar', 'radar\n  axis A, B\n  curve c1{1, 2}\n'],
    ['venn', 'venn\n  set A\n  set B\n  union A,B\n'],
    ['treeView', 'treeView\n  "root"\n    "leaf"\n'],
    ['treeview', 'treeview\n  "root"\n'],
    ['fishbone', 'fishbone\n  Root\n    Bone\n'],
    ['wardley', '---\ntitle: Map\n---\nwardley\n  component A [0.5, 0.5]\n'],
  ];

  for (const [alias, src] of aliasCases) {
    const res = parseCompat(src);
    assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), [], alias);
    assert.ok(res.diagnostics.some((d) => d.code === 'W_ALIAS_NOT_UPSTREAM'), alias);
    const out = serializeCompat(res.ir);
    assert.ok(out.includes(alias), `${alias} keyword preserved`);
    assert.equal(serializeCompat(parseCompat(out).ir), out, `${alias} idempotent`);
  }

  for (const kw of ['zenuml', 'eventmodeling', 'eventmodeling-beta', 'swimlane', 'agentflow', 'usecase', 'cynefin']) {
    const raw = `${kw}\n  title Keep Verbatim\n  A->>B: body\n`;
    const res = parseCompat(raw);
    assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
    assert.ok(res.diagnostics.some((d) => d.code === 'W_UNKNOWN_DIAGRAM'));
    assert.equal(res.ir.type, 'opaque');
    assert.equal(serializeCompat(res.ir), raw);
  }
});
