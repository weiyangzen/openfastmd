import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWire } from '@fastmd/diagram-port';
import { MAX_DOCUMENT_BYTES } from '@fastmd/diagram-port/linkage';
import { createBrowserHost } from './index.ts';
import type {
  BrowserFileLike,
  FileSystemFileHandleLike,
  HandlePermissionState,
  StorageLike,
} from './index.ts';

function createMemoryStorageSpy(): { storage: StorageLike; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, String(v));
      },
      removeItem: (k) => {
        map.delete(k);
      },
    },
  };
}

function createMockFile(name: string, content: string, lastModified = 1767225600000): BrowserFileLike {
  return {
    name,
    size: Buffer.byteLength(content, 'utf8'),
    lastModified,
    async text() {
      return content;
    },
  };
}

function createMockFileHandle(options: {
  name: string;
  initialText: string;
  permission?: HandlePermissionState;
  requestResult?: HandlePermissionState;
  failWrite?: boolean;
  deleted?: boolean;
}) {
  let currentText = options.initialText;
  let lastModified = 1767225600000;
  let permission: HandlePermissionState = options.permission ?? 'granted';
  let deleted = Boolean(options.deleted);
  let aborted = 0;
  let writes = 0;

  const handle: FileSystemFileHandleLike = {
    kind: 'file',
    name: options.name,
    async getFile() {
      if (deleted) {
        const err = new Error('File not found');
        err.name = 'NotFoundError';
        throw err;
      }
      return {
        name: options.name,
        size: Buffer.byteLength(currentText, 'utf8'),
        lastModified,
        async text() {
          return currentText;
        },
      };
    },
    async queryPermission() {
      return permission;
    },
    async requestPermission() {
      permission = options.requestResult ?? 'granted';
      return permission;
    },
    async createWritable() {
      if (permission !== 'granted') {
        const err = new Error('Write permission denied');
        err.name = 'NotAllowedError';
        throw err;
      }
      let staged = '';
      return {
        async write(data) {
          staged = typeof data === 'string' ? data : Buffer.from(data).toString('utf8');
          if (options.failWrite) {
            throw new Error('Disk write aborted');
          }
        },
        async close() {
          currentText = staged;
          lastModified += 10;
          writes += 1;
        },
        async abort() {
          aborted += 1;
        },
      };
    },
  };

  return {
    handle,
    readDisk: () => currentText,
    writeExternal(next: string) {
      currentText = next;
      lastModified += 5;
    },
    markDeleted() {
      deleted = true;
    },
    setPermission(next: HandlePermissionState) {
      permission = next;
    },
    stats: () => ({ writes, aborted, permission }),
  };
}

test('appData persists through storage and falls back to memory when storage is absent', async () => {
  const { storage, map } = createMemoryStorageSpy();
  const hostA = createBrowserHost({ storage });

  await hostA.shell.request('appData', { op: 'put', key: 'reader.theme', value: 'black' });
  await hostA.shell.request('appData', { op: 'put', key: 'reader.width', value: '960' });
  assert.ok([...map.values()].includes('black'));
  assert.equal((await hostA.shell.request('appData', { op: 'get', key: 'reader.theme' })).value, 'black');

  // Second instance on same storage reads and clears keys persisted by first instance.
  const hostB = createBrowserHost({ storage });
  assert.equal((await hostB.shell.request('appData', { op: 'get', key: 'reader.theme' })).value, 'black');
  await hostB.shell.request('appData', { op: 'delete', key: 'reader.width' });
  assert.equal((await hostB.shell.request('appData', { op: 'get', key: 'reader.width' })).value, undefined);

  await hostB.shell.request('appData', { op: 'clear' });
  assert.equal((await hostB.shell.request('appData', { op: 'get', key: 'reader.theme' })).value, undefined);
  assert.equal(map.size, 0);

  hostA.dispose();
  hostB.dispose();

  // In-memory fallback when no storage is supplied and globalThis.localStorage is absent.
  const fallbackHost = createBrowserHost();
  await fallbackHost.shell.request('appData', { op: 'put', key: 'mode', value: 'white' });
  assert.equal((await fallbackHost.shell.request('appData', { op: 'get', key: 'mode' })).value, 'white');
  await fallbackHost.shell.request('appData', { op: 'clear' });
  assert.equal((await fallbackHost.shell.request('appData', { op: 'get', key: 'mode' })).value, undefined);
  fallbackHost.dispose();
});

test('read-only File rejects saveDocument and provides offline downloadCopy fallback', async () => {
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    throw new Error('offline');
  }) as typeof fetch;

  const downloads: Array<{ filename: string; text: string; byteSize: number }> = [];
  const { storage, map } = createMemoryStorageSpy();
  const host = createBrowserHost({
    storage,
    now: () => 1767225600000,
    onDownload: (payload) => downloads.push(payload),
  });

  try {
    const openedEvents: unknown[] = [];
    host.shell.on('documentOpened', (ev) => {
      openedEvents.push(ev);
    });

    const file = createMockFile('notes.md', '# Hello\n\nRead only body.');
    const opened = await host.openFile(file, { via: 'picker' });

    assert.equal(opened.writable, false);
    assert.equal(opened.canPromptWrite, false);
    assert.equal(openedEvents.length, 1);
    assert.equal(validateWire('documentOpened', openedEvents[0]).ok, true);

    const loaded = await host.shell.request('loadDocument', { documentId: opened.documentId });
    assert.equal(loaded.text, '# Hello\n\nRead only body.');
    assert.equal(loaded.fingerprint.byteSize, Buffer.byteLength('# Hello\n\nRead only body.'));

    const saveAttempt = await host.shell.request('saveDocument', {
      documentId: opened.documentId,
      expectedFingerprint: loaded.fingerprint,
      edit: { startLine: 3, endLine: 4, lines: ['Edited body.'] },
    });
    assert.equal(saveAttempt.status, 'rejected');

    const copy = host.downloadCopy({
      documentId: opened.documentId,
      text: '# Hello\n\nEdited body.',
    });
    assert.equal(copy.filename, 'notes.md');
    assert.equal(copy.triggered, true);
    assert.equal(downloads.length, 1);
    assert.equal(downloads[0].text, '# Hello\n\nEdited body.');

    // Session-only ledger: present in recentLedger, not written to storage.
    const ledger = await host.shell.request('recentLedger', {});
    assert.equal(validateWire('recentLedger', ledger).ok, true);
    assert.equal(ledger.entries.length, 1);
    assert.equal(ledger.entries[0].entryId, opened.documentId);
    assert.equal(ledger.entries[0].missing, false);
    assert.equal(map.size, 0);
  } finally {
    globalThis.fetch = realFetch;
    host.dispose();
  }

  assert.equal(fetchCalls, 0);
});

test('writable FileSystemFileHandle persists atomically, guards conflicts, and enforces permissions and size limits', async () => {
  const mock = createMockFileHandle({
    name: 'plan.md',
    initialText: '# Plan\n\nStep 1\nStep 2',
    permission: 'granted',
  });
  const host = createBrowserHost({ now: () => 1767225601000 });

  const opened = await host.openFileHandle(mock.handle, { via: 'picker' });
  assert.equal(opened.writable, true);

  const saved = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: opened.fingerprint,
    edit: { startLine: 3, endLine: 4, lines: ['Step 1 (updated)'] },
  });
  assert.equal(saved.status, 'saved');
  assert.ok(saved.fingerprint);
  assert.equal(mock.readDisk(), '# Plan\n\nStep 1 (updated)\nStep 2');

  // Second save using updated fingerprint succeeds without false conflict.
  const second = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: saved.fingerprint,
    edit: { startLine: 4, endLine: 5, lines: ['Step 2 (updated)'] },
  });
  assert.equal(second.status, 'saved');
  assert.equal(mock.readDisk(), '# Plan\n\nStep 1 (updated)\nStep 2 (updated)');

  // External disk change triggers conflict without overwriting disk.
  mock.writeExternal('# External\n\nUntouched');
  const conflict = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: second.fingerprint!,
    edit: { startLine: 1, endLine: 2, lines: ['# Mine'] },
  });
  assert.equal(conflict.status, 'conflict');
  assert.equal(mock.readDisk(), '# External\n\nUntouched');

  // Reload updates fingerprint; oversized save (> 8 MiB) is rejected without touching disk.
  const reloaded = await host.shell.request('loadDocument', { documentId: opened.documentId });
  const oversized = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: reloaded.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['x'.repeat(MAX_DOCUMENT_BYTES + 1)] },
  });
  assert.equal(oversized.status, 'rejected');
  assert.equal(mock.readDisk(), '# External\n\nUntouched');

  // Denied permission rejects save.
  mock.setPermission('denied');
  const denied = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: reloaded.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['# Blocked'] },
  });
  assert.equal(denied.status, 'rejected');

  // Deleted backing handle surfaces missing: true in recentLedger.
  mock.markDeleted();
  const ledger = await host.recentSessionLedger();
  assert.equal(ledger.entries[0].missing, true);

  host.dispose();
});

test('handles prompt-to-granted write permission, write stream abort, synchronous file option, and wire validation', async () => {
  const promptMock = createMockFileHandle({
    name: 'draft.md',
    initialText: '# Draft',
    permission: 'prompt',
    requestResult: 'granted',
  });
  const host = createBrowserHost({
    file: createMockFile('initial.md', '# Initial'),
    requestPermissionOnSave: false,
  });

  // Synchronous read-only file option rejects saveDocument.
  const initDoc = await host.shell.request('loadDocument', { documentId: 'initial.md' });
  assert.equal(initDoc.text, '# Initial');
  const initSave = await host.shell.request('saveDocument', {
    documentId: 'initial.md',
    expectedFingerprint: initDoc.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['# Modified'] },
  });
  assert.equal(initSave.status, 'rejected');

  // Prompted handle stays non-writable until explicitly granted.
  const opened = await host.openFileHandle(promptMock.handle);
  assert.equal(opened.writable, false);
  assert.equal(opened.canPromptWrite, true);

  const blocked = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: opened.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['# Blocked'] },
  });
  assert.equal(blocked.status, 'rejected');

  const granted = await host.requestWritePermission(opened.documentId);
  assert.equal(granted, true);
  assert.equal((await host.canSave(opened.documentId)).writable, true);

  const saved = await host.shell.request('saveDocument', {
    documentId: opened.documentId,
    expectedFingerprint: opened.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['# Saved'] },
  });
  assert.equal(saved.status, 'saved');

  // Failing writable stream calls abort() and returns rejected.
  const abortMock = createMockFileHandle({
    name: 'fail.md',
    initialText: '# Fail',
    permission: 'granted',
    failWrite: true,
  });
  const failOpened = await host.openFileHandle(abortMock.handle);
  const failedSave = await host.shell.request('saveDocument', {
    documentId: failOpened.documentId,
    expectedFingerprint: failOpened.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['# Never'] },
  });
  assert.equal(failedSave.status, 'rejected');
  assert.equal(abortMock.stats().aborted, 1);
  assert.equal(abortMock.readDisk(), '# Fail');

  // Invalid bridge request payload fails wire validation with E_BRIDGE_INVALID.
  await assert.rejects(
    () => host.shell.request('appData', { op: 'put', key: '../invalid', value: 'x' }),
    (err: Error & { code?: string }) => err.code === 'E_BRIDGE_INVALID',
  );

  host.dispose();
});
