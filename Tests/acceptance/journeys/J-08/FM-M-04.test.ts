// J-08 full journey (FM-M-04): closed edition canvas edit -> host save -> reopen renders the edited fence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abs, bridge, envelope, linkage } from '../../lib/need.ts';
import { ROOT, closedEditionName, fences, golden } from '../../lib/repo.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';
import { join } from 'node:path';

test('J-08 full: dispatch on the closed canvas, save through the bridge, reopen without errors or extra files', async () => {
  const ed = await abs(join(ROOT, 'closed', 'edition', 'src', 'index' + '.ts'), `package ${closedEditionName()}`, 'FM-M-04');
  const L = await linkage(), E = await envelope();
  const md = golden('studio_metadata.md'), idx = fences(md).findIndex((f) => f.marker === 'studio:matrix');
  const h = (await bridge()).createMemoryHost({ documents: { 'doc-1': md } });
  const { document, el } = await newDocument();
  const e = ed.createClosedEdition({ mermaid: fakeMermaid(), document });
  const { text, fingerprint } = await h.shell.request('loadDocument', { documentId: 'doc-1' });
  const f = L.extractDiagramFences(text)[idx], patches: any[] = [];
  const m = await e.surface.mountExpandedCanvas(el(), { fence: { index: idx, lang: f.lang, source: f.source }, onPatch: (p: any) => patches.push(p) });
  await m.dispatch({ op: 'reorderAxis', order: ['ship', 'gate', 'plan'] });
  assert.equal(patches.length, 1);
  const edit = L.diagramPatchToDocumentEdit(text, patches[0]);
  assert.equal((await h.shell.request('saveDocument', { documentId: 'doc-1', expectedFingerprint: fingerprint, edit })).status, 'saved');
  const nf = L.extractDiagramFences(h.readDisk('doc-1'))[idx];
  assert.deepEqual(E.decodeFence(nf.source).mallard.canvas.matrixOrder, ['ship', 'gate', 'plan']);
  const again = await e.surface.mountInline(el(), { fence: { index: idx, lang: nf.lang, source: nf.source } });
  assert.deepEqual(again.diagnostics.filter((d: any) => d.severity === 'error'), []);
  assert.deepEqual([...h.listFiles()], ['doc-1']);
});
