// J-09 full journey (FM-M-04): closed edition dual view and conflict handling end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abs, bridge } from '../../lib/need.ts';
import { ROOT, closedEditionName, closedMod, fences, golden, goldenFence } from '../../lib/repo.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';
import { join } from 'node:path';

test('J-09 full: closed edition selectCell on the golden DSM, then a conflicting save keeps the disk', async () => {
  const ed = await abs(join(ROOT, 'closed', 'edition', 'src', 'index' + '.ts'), `package ${closedEditionName()}`, 'FM-M-04');
  const { document, el } = await newDocument();
  const e = ed.createClosedEdition({ mermaid: fakeMermaid(), document });
  const f = goldenFence('topology:matrix');
  const m = await e.surface.mountExpandedCanvas(el(), { fence: { index: 0, lang: f.lang, source: f.source }, onPatch: () => {} });
  e.surface.setDualViewMode('split');
  assert.equal(m.selectCell('surfaces', 'hosts')[0].edgeIds.length, 1);
  const { createCanvasSession } = await closedMod('session', 'FM-M-04');
  const md = golden('agent_topologies.md'), idx = fences(md).findIndex((x) => x.marker === 'topology:matrix');
  const h = (await bridge()).createMemoryHost({ documents: { d: md } });
  const s = createCanvasSession({ bridge: h.shell, documentId: 'd' });
  await s.open();
  await s.apply(idx, { op: 'reorderAxis', order: ['hosts', 'surfaces', 'dialects', 'core', 'spec'] });
  h.writeExternal('d', 'x');
  assert.equal((await s.save()).status, 'conflict');
  assert.equal(h.readDisk('d'), 'x');
});
