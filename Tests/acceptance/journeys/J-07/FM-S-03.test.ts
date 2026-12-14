// J-07 slice of FM-S-03: the closed adapter renders graph/tree/matrix cards polychrome for all 10 flagship presets, both polarities.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';
import { closedMod } from '../../lib/repo.ts';
import { stubDialects } from '../../lib/samples.ts';
import { isMonochrome } from '../../lib/guards.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';

const adapter = async () => (await closedMod('canvas', 'FM-S-03')).createClosedColorMallardAdapter;

test('J-07 closed adapter identity: closed / polychrome / interactive canvas / style presets', async () => {
  const { document } = await newDocument();
  const s = (await adapter())({ dialects: stubDialects(await core()), mermaid: fakeMermaid(), document });
  assert.deepEqual([s.edition, s.colorMode, s.supportsInteractiveCanvas, s.supportsStylePresets], ['closed', 'polychrome', true, true]);
});

test('J-07 10 flagship presets x light/dark x graph/tree/matrix render colourful, script-free cards', async () => {
  const { presetIds } = await closedMod('stylization', 'FM-S-01');
  assert.equal(presetIds.length, 10);
  const { document, el } = await newDocument();
  const s = (await adapter())({ dialects: stubDialects(await core()), mermaid: fakeMermaid(), document });
  for (const preset of presetIds) for (const polarity of ['light', 'dark']) {
    s.setPolarity(polarity);
    for (const kw of ['flowchart LR\n  plan --> gate', 'tree TD\n  root "R"\n    a "A"', 'matrix dsm\n  axes: [a, b, c]']) {
      const source = `---\nmallard:\n  style: { preset: "${preset}" }\n---\n${kw}`;
      const host = el();
      const m = await s.mountInline(host, { fence: { index: 0, lang: kw.startsWith('flowchart') ? 'mermaid' : 'mallard', source }, polarity });
      assert.deepEqual(m.diagnostics.filter((d: any) => d.severity === 'error'), []);
      assert.ok(host.innerHTML.includes('<svg') && !/<script/i.test(host.innerHTML), `${preset} ${polarity}`);
      assert.ok(!isMonochrome('c.html', host.innerHTML), `${preset} ${polarity}: closed cards are polychrome`);
      m.dispose();
    }
  }
});
