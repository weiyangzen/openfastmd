// J-08 slice of FM-S-04: canvas session over the bridge: apply, undo/redo, save, reopen; nothing else is written.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridge, envelope, linkage } from '../../lib/need.ts';
import { closedMod, fences, golden } from '../../lib/repo.ts';

test('J-08 session: moveNode -> save -> reopen shows the new coordinates; prose and other fences byte-identical', async () => {
  const { createCanvasSession } = await closedMod('session', 'FM-S-04');
  const L = await linkage(), E = await envelope();
  const md = golden('studio_metadata.md');
  const idx = fences(md).findIndex((f) => f.marker === 'studio:flowchart');
  const h = (await bridge()).createMemoryHost({ documents: { 'doc-1': md } });
  const s = createCanvasSession({ bridge: h.shell, documentId: 'doc-1' });
  await s.open();
  await s.apply(idx, { op: 'moveNode', nodeId: 'ship', x: 300, y: 20 });
  const edited = s.draft();
  await s.apply(idx, { op: 'moveNode', nodeId: 'ship', x: 1, y: 1 });
  await s.undo();
  assert.equal(s.draft(), edited, 'undo restores the previous draft');
  await s.redo();
  await s.undo();
  const r = await s.save();
  assert.equal(r.status, 'saved');
  assert.equal(h.readDisk('doc-1'), edited);
  const disk = L.extractDiagramFences(h.readDisk('doc-1')), orig = L.extractDiagramFences(md);
  assert.deepEqual(E.decodeFence(disk[idx].source).mallard.canvas.nodes.ship, [300, 20]);
  assert.deepEqual(disk.filter((_: any, i: number) => i !== idx).map((f: any) => f.source), orig.filter((_: any, i: number) => i !== idx).map((f: any) => f.source));
  assert.equal(h.readDisk('doc-1').replace(/```mermaid[\s\S]*?```/g, ''), md.replace(/```mermaid[\s\S]*?```/g, ''));
  const again = createCanvasSession({ bridge: h.shell, documentId: 'doc-1' });
  await again.open();
  assert.equal(again.draft(), edited);
  assert.deepEqual([...h.listFiles()], ['doc-1'], 'no sidecar, backup or temp files');
});
