import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import { hasZeroChroma } from './chroma.ts';
import { renderMatrixHtml } from './matrix_html.ts';

test('renderMatrixHtml renders semantic table with headers, one cell per entry, DSM [CYCLE] markers, and zero chroma', () => {
  const m = core.matrix({
    kind: 'dsm',
    rows: ['spec', 'core', 'ui'],
    values: [
      [0, 1, 0],
      [0, 0, 1],
      [0.5, 0, 0],
    ],
    edgeIds: [
      [[], ['e1'], []],
      [[], [], ['e2']],
      [['e3'], [], []],
    ],
  });

  const light = renderMatrixHtml(m);
  const dark = renderMatrixHtml(m, { polarity: 'dark' });

  assert.ok(light.startsWith('<table') && light.endsWith('</table>'));
  assert.ok(light.includes('<thead>') && light.includes('<tbody>'));
  assert.equal((light.match(/<td\b/g) ?? []).length, 9);
  assert.equal((light.match(/<th\b/g) ?? []).length, 7);
  assert.equal((light.match(/\[CYCLE\]/g) ?? []).length, 2);
  assert.ok(light.includes('data-edge-ids="e1"'));
  assert.ok(light.includes('data-feedback="cycle"'));
  assert.ok(!/<script/i.test(light));
  assert.equal(hasZeroChroma(light), true);
  assert.equal(hasZeroChroma(dark), true);
  assert.notEqual(light, dark);
});

test('renderMatrixHtml escapes XML special characters in axis labels', () => {
  const m = core.matrix({
    kind: 'incidence',
    rows: ['<v1&>'],
    cols: ['e"1'],
    values: [[-1]],
  });
  const html = renderMatrixHtml(m);
  assert.ok(html.includes('&lt;v1&amp;&gt;'));
  assert.ok(html.includes('e&quot;1'));
  assert.equal(hasZeroChroma(html), true);
});
