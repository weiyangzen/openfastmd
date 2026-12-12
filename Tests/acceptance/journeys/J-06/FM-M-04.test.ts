// J-06 full journey (FM-M-04): the open edition renders every golden fence chroma-0 and keeps mallard: metadata on save.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linkage, pkg } from '../../lib/need.ts';
import { GOLDEN_DOCS, fences, golden } from '../../lib/repo.ts';
import { chroma, closedSymbols } from '../../lib/guards.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';

test('J-06 full: open edition renders all golden fences in pure black and white, offline, without closed symbols', async () => {
  const wiring = await pkg('@fastmd/edition-wiring', 'FM-M-04', 'packages/edition-wiring');
  const { document, el } = await newDocument();
  const ed = wiring.createOpenEdition({ mermaid: fakeMermaid(), document });
  assert.deepEqual([ed.edition, ed.surface.edition, ed.surface.colorMode], ['open', 'open', 'monochrome-bw']);
  const out: Record<string, string> = {};
  for (const doc of GOLDEN_DOCS) for (const [i, f] of fences(golden(doc)).entries()) {
    const host = el();
    const m = await ed.surface.mountInline(host, { fence: { index: i, lang: f.lang, source: f.source } });
    assert.deepEqual(m.diagnostics.filter((d: any) => d.severity === 'error'), [], `${doc} ${f.marker}`);
    assert.ok(!/<script/i.test(host.innerHTML));
    out[`${doc}-${i}.html`] = host.innerHTML;
  }
  for (const g of [chroma(out), closedSymbols(out)]) assert.equal(g.status, 0, g.out);
});

test('J-06 (3) full: editing another paragraph leaves every fence (mallard: headers included) byte-identical', async () => {
  const { extractDiagramFences } = await linkage();
  const md = golden('studio_metadata.md');
  const edited = md.replace(/^这一段是可编辑正文.*$/m, 'Edited paragraph in the open edition.');
  assert.notEqual(edited, md);
  assert.deepEqual(extractDiagramFences(edited).map((f: any) => f.source), extractDiagramFences(md).map((f: any) => f.source));
});
