// J-08 slice of FM-P-07: in-memory bridge + host: validated envelopes, load/save/conflict, app data, recents, no extra files.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridge } from '../../lib/need.ts';
import { failsWith, golden, splice } from '../../lib/repo.ts';

const DOC = golden('studio_metadata.md');

test('J-08 host kinds and the memory bridge: request/handle, emit/on, invalid payloads rejected', async () => {
  const B = await bridge();
  assert.deepEqual(B.HOST_KINDS, ['macos-wkwebview', 'tauri-ipc', 'ios-wkwebview', 'android-webview', 'browser']);
  const { shell, host } = B.createMemoryBridge();
  host.handle('loadDocument', async ({ documentId }: any) => ({ text: `doc ${documentId}`, fingerprint: { mtimeMs: 1, byteSize: 5 } }));
  assert.equal((await shell.request('loadDocument', { documentId: 'a' })).text, 'doc a');
  const seen: any[] = [];
  shell.on('documentOpened', (p: any) => seen.push(p));
  const opened = { documentId: 'a', displayName: 'a.md', redactedPath: 'notes/a.md', openedAt: '2026-12-05T10:00:00Z', via: 'space' };
  await host.emit('documentOpened', opened);
  assert.deepEqual(seen, [opened]);
  await failsWith(() => host.emit('documentOpened', { ...opened, redactedPath: '/' + 'abs/a.md' }), 'E_BRIDGE_INVALID', 'absolute redactedPath');
  await failsWith(() => shell.request('saveDocument', { documentId: 'a' }), 'E_BRIDGE_INVALID', 'saveRequest without edit');
  await failsWith(() => shell.request('appData', { op: 'put', key: 'Bad Key', value: 'x' }), 'E_BRIDGE_INVALID', 'appData key');
});

test('J-08 memory host: load, save with fingerprint, conflict keeps the disk, selection reads nothing, no extra files', async () => {
  const h = (await bridge()).createMemoryHost({ documents: { 'doc-1': DOC, 'doc-2': '# two' } });
  const events: any[] = [];
  h.shell.on('documentOpened', (p: any) => events.push(p));
  h.selectionChanged(['doc-1', 'doc-2']);
  h.selectionChanged([]);
  assert.deepEqual([h.stats.fileReads, events.length], [0, 0], 'selection changes read nothing and emit nothing');
  await h.openDocument('doc-1', 'space');
  assert.deepEqual(events.map((e) => [e.documentId, e.via, e.redactedPath]), [['doc-1', 'space', 'doc-1']]);
  const { text, fingerprint } = await h.shell.request('loadDocument', { documentId: 'doc-1' });
  assert.equal(text, DOC);
  const edit = { startLine: 3, endLine: 4, lines: ['Saved through the memory host.'] };
  const saved = await h.shell.request('saveDocument', { documentId: 'doc-1', expectedFingerprint: fingerprint, edit });
  assert.equal(saved.status, 'saved');
  assert.equal(h.readDisk('doc-1'), splice(DOC, edit));
  h.writeExternal('doc-1', 'changed elsewhere');
  const stale = await h.shell.request('saveDocument', { documentId: 'doc-1', expectedFingerprint: saved.fingerprint, edit });
  assert.equal(stale.status, 'conflict');
  assert.equal(h.readDisk('doc-1'), 'changed elsewhere');
  assert.deepEqual([...h.listFiles()].sort(), ['doc-1', 'doc-2']);
  assert.ok(h.stats.fileWrites >= 1);
});

test('J-08 memory host app data and recent ledger', async () => {
  const h = (await bridge()).createMemoryHost({ documents: { 'doc-1': DOC } });
  const ad = (p: any) => h.shell.request('appData', p);
  await ad({ op: 'put', key: 'history.panel', value: 'collapsed' });
  assert.equal((await ad({ op: 'get', key: 'history.panel' })).value, 'collapsed');
  assert.deepEqual([...h.listFiles()].sort(), ['appdata/history.panel', 'doc-1']);
  await ad({ op: 'delete', key: 'history.panel' });
  assert.equal((await ad({ op: 'get', key: 'history.panel' })).value, undefined);
  await ad({ op: 'put', key: 'a', value: '1' });
  await ad({ op: 'clear' });
  assert.deepEqual([...h.listFiles()], ['doc-1']);
  await h.openDocument('doc-1', 'open-with');
  const { entries } = await h.shell.request('recentLedger', {});
  assert.deepEqual(entries.map((e: any) => [e.displayName, e.missing]), [['doc-1', false]]);
});
