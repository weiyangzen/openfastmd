import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graph, searchTree, wiringDiagram, mathPlot, parseExpression } from '@mallard/core';
import { kinds, compileDiagramScene } from '@mallard/scene';
import { bwRegistry, renderDiagramToSvg, renderSceneToSvg, hasZeroChroma } from './index.ts';

test('16 callable pure painters, escaped labels and neutral hatch fills for both polarities', () => {
  assert.deepEqual(Object.keys(bwRegistry), [...kinds]);
  assert.ok(Object.isFrozen(bwRegistry));
  assert.equal(Object.getPrototypeOf(bwRegistry), null);
  const ir = graph({ nodes: [{ id: 'A', label: '"&<script>☃\'' }, 'B'], edges: [['A', 'B']] });
  const scene = compileDiagramScene(ir);
  for (const polarity of ['light', 'dark'] as const) {
    const svg = renderSceneToSvg(scene, { polarity });
    assert.match(svg, /&quot;&amp;&lt;script&gt;☃&apos;/);
    assert.equal(hasZeroChroma(svg), true);
    for (const [, r, g, b] of svg.matchAll(/(?:stroke|fill)="#(..)(..)(..)"/g))
      assert.equal(r === g && g === b, true);
    assert.doesNotMatch(svg, /mallard-arrow|<script|<foreignObject/);
    const stats = searchTree({ mode: 'mcts', root: { id: 's', N: 10, V: 0.7, P: 0.3 } });
    const meter = renderDiagramToSvg(stats, { polarity });
    assert.match(meter, /<pattern/);
    assert.match(meter, />N<\/text>/);
    assert.ok(hasZeroChroma(meter));
    const ports = renderDiagramToSvg(
      wiringDiagram({
        boxes: [{ id: 'n', inputs: [{ name: 'input', type: 'Text' }], outputs: [] }],
        wires: [],
      }),
      { polarity },
    );
    assert.match(ports, /input Text/);
    assert.ok(hasZeroChroma(ports));
  }
});
test('static writer uses hatches for negative integral pieces with no ambient markers', () => {
  const ir = mathPlot({
    x: [-2, 2],
    y: [-2, 2],
    samples: 64,
    curves: [{ id: 'x', expr: parseExpression('x') }],
    overlays: [{ kind: 'integral', curve: 'x', a: -1, b: 1 }],
  });
  const svg = renderDiagramToSvg(ir);
  assert.match(svg, /url\(#s[0-9a-f]{32}-i\d+-d\d+\)/);
  assert.doesNotMatch(svg, /data-pick|role="button"/);
});
