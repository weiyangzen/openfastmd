// J-09 slice of FM-S-04: a disk change during editing is a conflict: disk untouched, draft kept, reload adopts disk.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridge } from '../../lib/need.ts';
import { closedMod, fences, golden } from '../../lib/repo.ts';

test('J-09 conflict: external write between open and save -> status conflict, disk untouched, draft retained', async () => {
  const { createCanvasSession } = await closedMod('session', 'FM-S-04');
  const md = golden('studio_metadata.md'), idx = fences(md).findIndex((f) => f.marker === 'studio:matrix');
  const h = (await bridge()).createMemoryHost({ documents: { 'doc-1': md } });
  const s = createCanvasSession({ bridge: h.shell, documentId: 'doc-1' });
  await s.open();
  await s.apply(idx, { op: 'reorderAxis', order: ['gate', 'plan', 'ship'] });
  const draft = s.draft();
  assert.notEqual(draft, md);
  const external = md + '\nAppended by another editor.\n';
  h.writeExternal('doc-1', external);
  const r = await s.save();
  assert.equal(r.status, 'conflict');
  assert.equal(h.readDisk('doc-1'), external);
  assert.equal(s.draft(), draft);
  await s.reload();
  assert.equal(s.draft(), external);
  assert.deepEqual([...h.listFiles()], ['doc-1']);
});
