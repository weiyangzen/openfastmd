// J-09 slice of FM-S-03: graph/matrix dual view; selecting a cell highlights its edges and exact source lines.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';
import { closedMod, goldenFence, lines } from '../../lib/repo.ts';
import { stubDialects } from '../../lib/samples.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';

test('J-09 split view: selectCell on the DSM fence returns highlightEdges + the cell source span; external updates re-sync', async () => {
  const { createClosedColorMallardAdapter } = await closedMod('canvas', 'FM-S-03');
  const { document, el } = await newDocument();
  const s = createClosedColorMallardAdapter({ dialects: stubDialects(await core()), mermaid: fakeMermaid(), document });
  const f = goldenFence('topology:matrix');
  const m = await s.mountExpandedCanvas(el(), { fence: { index: 0, lang: f.lang, source: f.source }, onPatch: () => {} });
  for (const mode of ['graph', 'matrix', 'split']) s.setDualViewMode(mode);
  const line = (needle: string) => lines(f.source).findIndex((l) => l.includes(needle)) + 1;
  const ev = m.selectCell('spec', 'core');
  assert.deepEqual(ev.map((e: any) => e.type), ['highlightEdges', 'highlightSourceSpans']);
  assert.equal(ev[0].edgeIds.length, 1);
  assert.deepEqual(ev[1].spans.map((sp: any) => sp.start.line), [line('(spec, core)')]);
  const next = f.source.replace('(core, dialects) = 1 "ir"', '(core, dialects) = 1 "ir"\n    (spec, hosts) = 1 "docs"');
  await s.applyExternalSourceUpdate(0, next);
  const ev2 = m.selectCell('spec', 'hosts');
  assert.deepEqual(ev2[1].spans.map((sp: any) => sp.start.line), [lines(next).findIndex((l) => l.includes('(spec, hosts)')) + 1]);
  assert.deepEqual(m.selectCell('dialects', 'spec')[0].edgeIds, [], 'a zero cell highlights nothing');
});
