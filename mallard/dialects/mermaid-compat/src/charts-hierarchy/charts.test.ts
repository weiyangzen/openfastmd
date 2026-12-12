import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAdjacencyMatrix, validate } from '@mallard/core';
import { parse, serialize } from './index.ts';

test('pie parses showData, floats, rejects negative slices with line/col, and serializes edits', () => {
  const src = [
    '---',
    'title: Composition',
    '---',
    'pie showData',
    '  title Elements',
    '  "Calcium" : 42.96',
    '  "Iron" : 5',
  ].join('\n');
  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'pie');
  if (res.ir.type !== 'pie') return;
  assert.equal(res.ir.showData, true);
  assert.equal(res.ir.sections.length, 2);
  assert.equal(res.ir.sections[0].value, 42.96);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  res.ir.sections[1].value = 12.5;
  assert.match(serialize(res.ir), /"Iron" : 12\.5/);

  const neg = parse('pie\n  "Bad" : -3.5\n');
  const errs = neg.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].line, 2);
});

test('quadrantChart parses axes, points, neutral styles, and rejects out-of-range or unsupported fill', () => {
  const src = [
    'quadrantChart',
    '  x-axis Low --> High',
    '  y-axis Cold -->',
    '  quadrant-1 Expand',
    '  Alpha:::c1: [0.25, 0.75] radius: 10, color: #333333, stroke-color: #808080, stroke-width: 2px',
    '  classDef c1 color: #000000, radius: 8',
  ].join('\n');
  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'quadrantChart');
  if (res.ir.type !== 'quadrantChart') return;
  assert.equal(res.ir.points[0].x, 0.25);
  assert.equal(res.ir.quadrants[1], 'Expand');
  assert.equal(serialize(parse(serialize(res.ir)).ir), serialize(res.ir));

  for (const bad of [
    'quadrantChart\n  A: [1.5, 0.5]\n',
    'quadrantChart\n  classDef c1 fill: #000000\n',
  ]) {
    assert.ok(parse(bad).diagnostics.some((d) => d.severity === 'error'));
  }
});

test('xychart parses horizontal, categories, numeric bounds, signed decimals, and rejects invalid axes', () => {
  const src = [
    'xychart-beta horizontal',
    '  title "Monthly Metrics"',
    '  x-axis "Months" [jan, "feb 2", mar]',
    '  y-axis "Score" -5 --> 20',
    '  bar "B1" [+1.3, .6, -.34]',
    '  line [2, 4, 6]',
  ].join('\n');
  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'xychart');
  if (res.ir.type !== 'xychart') return;
  assert.equal(res.ir.orientation, 'horizontal');
  assert.equal(res.ir.xAxis?.kind, 'band');
  assert.deepEqual(res.ir.series[0].values, [1.3, 0.6, -0.34]);
  assert.equal(serialize(parse(serialize(res.ir)).ir), serialize(res.ir));

  for (const bad of [
    'xychart\n  title Unquoted\n',
    'xychart\n  y-axis Y [a, b]\n',
    'xychart\n  x-axis X aaa --> 10\n',
    'xychart\n  line [1, [2, 3]\n',
  ]) {
    assert.ok(parse(bad).diagnostics.some((d) => d.severity === 'error'));
  }
});

test('sankey handles CSV quoted commas/quotes, __proto__ nodes, empty lines, and @mallard/core matrix projection', () => {
  const src = [
    'sankey-beta',
    '',
    '%% comment row',
    '__proto__,"Node, ""A""",12.5',
    '"Node, ""A""",Sink,7.5',
  ].join('\n');
  const res = parse(src);
  assert.deepEqual(res.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(res.ir.type, 'sankey');
  if (res.ir.type !== 'sankey') return;
  assert.equal(res.ir.links.length, 2);
  assert.equal(res.ir.links[0].target, 'Node, "A"');
  const adj = toAdjacencyMatrix(res.ir);
  assert.ok(adj.rows.includes('__proto__'));
  assert.equal(serialize(parse(serialize(res.ir)).ir), serialize(res.ir));

  assert.ok(parse('sankey-beta\n').diagnostics.some((d) => d.severity === 'error'));
  assert.ok(parse('sankey\n  a,b\n').diagnostics.some((d) => d.severity === 'error'));
});

test('radar, venn, and info parse full features and reject invalid clauses', () => {
  const radarSrc = [
    'radar-beta',
    '  axis Agility, Stam["Stamina"], Intel["Intelligence"]',
    '  curve N1["One"]{',
    '    Intel 5, Agility 2, Stam 3',
    '  }',
    '  showLegend false',
    '  ticks 4',
    '  graticule polygon',
  ].join('\n');
  const rRes = parse(radarSrc);
  assert.deepEqual(rRes.diagnostics.filter((d) => d.severity === 'error'), []);
  if (rRes.ir.type === 'radar') {
    assert.deepEqual(rRes.ir.curves[0].entries, [2, 3, 5]);
    assert.equal(rRes.ir.options.graticule, 'polygon');
  }
  assert.ok(parse('radar-beta\n  axis a, b\n  curve c{1, a 2}\n').diagnostics.some((d) => d.severity === 'error'));

  const vennSrc = [
    'venn-beta',
    '  title "Overlap"',
    '  set A["Alpha"]:15',
    '    text a1["One"]',
    '  set B["Beta"]:10',
    '  union A,B["Both"]:3',
    '  style A,B fill:white, color:black',
  ].join('\n');
  const vRes = parse(vennSrc);
  assert.deepEqual(vRes.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(serialize(parse(serialize(vRes.ir)).ir), serialize(vRes.ir));
  assert.ok(parse('venn-beta\n  set A\n  union A,Missing\n').diagnostics.some((d) => d.severity === 'error'));

  const iRes = parse('info\n  showInfo\n');
  assert.deepEqual(iRes.diagnostics.filter((d) => d.severity === 'error'), []);
  assert.equal(iRes.ir.type, 'info');
  assert.ok(parse('info diagram\n').diagnostics.some((d) => d.severity === 'error'));
});
