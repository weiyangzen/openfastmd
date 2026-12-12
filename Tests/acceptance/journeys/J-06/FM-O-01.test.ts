// J-06 slice of FM-O-01: the open adapter renders every input in pure black and white, offline, with diagnostics cards.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, mod } from '../../lib/need.ts';
import { stubDialects } from '../../lib/samples.ts';
import { isMonochrome } from '../../lib/guards.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';
import { goldenFence } from '../../lib/repo.ts';

const renderer = () => mod('packages/surfaces/open-bw/src/renderer', 'FM-O-01');
test('J-06 open adapter identity: open / monochrome-bw / no canvas / no presets; canvas refused', async () => {
  const { document, el } = await newDocument();
  const s = (await renderer()).createOpenBWDiagramSurface({ dialects: stubDialects(await core()), mermaid: fakeMermaid(), document });
  assert.deepEqual([s.edition, s.colorMode, s.supportsInteractiveCanvas, s.supportsStylePresets], ['open', 'monochrome-bw', false, false]);
  await assert.rejects(s.mountExpandedCanvas(el(), { fence: { index: 0, lang: 'mallard', source: 'tree TD\n  a "A"' } }), (e: any) => e.code === 'E_CANVAS_UNSUPPORTED');
});

test('J-06 (1) mermaid with colourful classDef and the 7 topologies render with chroma 0 in both polarities, no script', async () => {
  const { document, el } = await newDocument();
  const mm = fakeMermaid();
  const s = (await renderer()).createOpenBWDiagramSurface({ dialects: stubDialects(await core()), mermaid: mm, document });
  const inputs = [goldenFence('studio:flowchart'), ...['tree', 'behaviorTree', 'searchTree', 'matrix', 'dag', 'hypergraph', 'petriNet', 'wiringDiagram'].map((t) => goldenFence(`topology:${t}`))];
  for (const polarity of ['light', 'dark']) {
    s.setPolarity(polarity);
    for (const [index, f] of inputs.entries()) {
      const host = el();
      const m = await s.mountInline(host, { fence: { index, lang: f.lang, source: f.source }, polarity });
      assert.deepEqual(m.diagnostics.filter((d: any) => d.severity === 'error'), [], f.marker!);
      assert.ok(host.innerHTML.includes('<svg') && !/<script/i.test(host.innerHTML), f.marker!);
      assert.ok(isMonochrome('o.html', host.innerHTML), `${f.marker} ${polarity}`);
      m.dispose();
    }
  }
  assert.ok(mm.calls.render.length >= 2 && mm.calls.render.every((c) => !c.text.includes('mallard:')));
});

test('J-06 syntax errors and unknown diagrams show a black-and-white diagnostics card with line and column', async () => {
  const { document, el } = await newDocument();
  const diag = { code: 'W_UNKNOWN_DIAGRAM', severity: 'warning', line: 2, column: 5, message: 'unknown diagram' };
  const s = (await renderer()).createOpenBWDiagramSurface({ dialects: stubDialects(await core(), diag), mermaid: fakeMermaid(), document });
  const host = el();
  await s.mountInline(host, { fence: { index: 0, lang: 'mermaid', source: 'zenuml\n    A->B: x' } });
  const card = host.querySelector('[data-diagnostic-code]');
  assert.ok(card, host.innerHTML);
  assert.deepEqual([card.getAttribute('data-diagnostic-code'), card.getAttribute('data-line'), card.getAttribute('data-column')], ['W_UNKNOWN_DIAGRAM', '2', '5']);
  assert.ok(isMonochrome('card.html', host.innerHTML));
});
