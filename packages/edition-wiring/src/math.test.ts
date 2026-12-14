import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createOpenEdition } from './index.ts';
import { createWiredSurface } from './browser.ts';
import { hasZeroChroma } from '@mallard/render-bw';
const examples = [
  'commutativeDiagram\nobject A (0,0) "A"\nobject B (0,1) "B"\narrow f: A -> B',
  'hasseDiagram\na < b',
  'mathPlot x [-3,3] y [-2,5] samples 320\ncurve f = x^2',
  'vennDiagram universe "Ω"\nset A\nset B\nA overlap B\nregion A "x" shade',
  'proofTree\nassume a: "A"\nroot a',
  'phasePortrait x [-2,2] y [-2,2]\ndx/dt = -y\ndy/dt = x\ngrid 16 normalized\nstep 0.025 steps 250\ntrajectory (1,0)',
  'markovChain\nstate A initial\nstate B absorbing\nedge go: A -> B p=1\nedge done: B -> B p=1',
];
test('both Open assemblies omit contributions even on prototypes', () => {
  for (const surface of [createOpenEdition().surface, createWiredSurface()]) {
    for (const key of ['documentSkin', 'exportOfflineHtml'] as const) {
      assert.equal(surface[key], undefined);
      assert.ok(!(key in surface));
      assert.ok(!Object.hasOwn(surface, key));
    }
    surface.dispose();
  }
});
for (const source of examples)
  test('monochrome scene dispatch ' + source.split(/\s/)[0], async () => {
    const { surface } = createOpenEdition({
      mermaid: { render: async () => assert.fail('unexpected upstream render') },
    });
    const host = { innerHTML: '' };
    const handle = await surface.mountInline(host, {
      fence: { index: 0, lang: 'mallard', source },
      onPatch: () => assert.fail(),
    });
    assert.match(host.innerHTML, /<svg/, JSON.stringify(handle.diagnostics));
    assert.ok(hasZeroChroma(host.innerHTML));
    const scene = handle.scene;
    surface.setPolarity('dark');
    assert.equal(handle.scene, scene);
    if (source.startsWith('markovChain')) {
      assert.deepEqual(handle.views, ['graph', 'matrix', 'split']);
      for (const view of handle.views!) {
        await handle.setView!(view);
        assert.ok(
          host.innerHTML.includes('data-fastmd-view="' + view + '"') && host.innerHTML.includes('data-pick'),
        );
        assert.ok(hasZeroChroma(host.innerHTML));
      }
    }
    handle.dispose();
    surface.dispose();
  });
