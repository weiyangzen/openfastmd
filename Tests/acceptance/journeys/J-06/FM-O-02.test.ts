// J-06 slice of FM-O-02: open viewer toolbar, byte-exact copy of closed metadata, read-only, zero closed/colour leakage.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, pkg } from '../../lib/need.ts';
import { stubDialects } from '../../lib/samples.ts';
import { closedSymbols, isMonochrome } from '../../lib/guards.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';
import { goldenFence } from '../../lib/repo.ts';

const openBw = () => pkg('@fastmd/open-bw', 'FM-O-02', 'packages/surfaces/open-bw');

test('J-06 (3) a fence carrying closed mallard.style/canvas opens with zero errors and copySource is byte-exact', async () => {
  const o = await openBw();
  const { document, el } = await newDocument();
  const s = o.createOpenBWDiagramSurface({ dialects: stubDialects(await core()), mermaid: fakeMermaid(), document });
  assert.deepEqual(o.toolbarActions(), ['copy-source', 'view-matrix', 'edit-markdown-block']);
  for (const marker of ['studio:flowchart', 'studio:behaviorTree', 'studio:matrix']) {
    const f = goldenFence(marker), fence = { index: 0, lang: f.lang, source: f.source };
    const patches: any[] = [];
    const host = el();
    const m = await s.mountInline(host, { fence, onPatch: (p: any) => patches.push(p) });
    assert.deepEqual(m.diagnostics.filter((d: any) => d.severity === 'error'), [], marker);
    assert.equal(o.copySource(fence), f.source, marker);
    assert.ok(isMonochrome('v.html', host.innerHTML), marker);
    s.setReadOnly(false);
    s.applyExternalSourceUpdate(0, f.source);
    assert.deepEqual(patches, [], `${marker}: the open edition never writes diagram metadata`);
  }
});

test('J-06 View B&W Matrix Table is a chroma-0 table; rendered output names no closed package or preset', async () => {
  const o = await openBw();
  const f = goldenFence('studio:flowchart');
  const html = o.viewMatrixTable({ index: 0, lang: f.lang, source: f.source });
  assert.ok(/<table/.test(html) && isMonochrome('t.html', html));
  const scan = closedSymbols({ 'matrix.html': html });
  assert.equal(scan.status, 0, scan.out);
});
