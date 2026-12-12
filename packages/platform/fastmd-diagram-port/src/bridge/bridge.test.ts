import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as rootEntry from '../index.ts';
import {
  assertValidBridgeEnvelope,
  assertValidBridgePayload,
  BRIDGE_PROTOCOL_VERSION,
  createAndroidWebViewTransport,
  createBrowserDirectTransport,
  createHostTransport,
  createIOSWKWebViewTransport,
  createMacOSWKWebViewTransport,
  createMemoryBridge,
  createMemoryHost,
  createTauriIpcTransport,
  createTransportBridgeEndpoint,
  HOST_KINDS,
  validateBridgeMessage,
} from './index.ts';
import type { HostBridgeTransport, HostKind } from './index.ts';
import type { BridgeMessage } from '../port/index.ts';

async function assertRejectsCode(fn: () => unknown, expectedCode: string, label: string): Promise<void> {
  let caught: (Error & { code?: string }) | null = null;
  try {
    await fn();
  } catch (err) {
    caught = err as Error & { code?: string };
  }
  assert.ok(caught, `${label}: expected rejection`);
  assert.equal(caught.code, expectedCode, `${label}: expected code ${expectedCode}, got ${caught.code ?? caught.message}`);
}

test('package root src/index.ts re-exports port, linkage, shell, and bridge surfaces', () => {
  assert.ok(Array.isArray(rootEntry.PORT_MEMBERS));
  assert.equal(typeof rootEntry.extractDiagramFences, 'function');
  assert.equal(typeof rootEntry.applyDiagramSourcePatch, 'function');
  assert.equal(typeof rootEntry.OFFLINE_CSP, 'string');
  assert.equal(typeof rootEntry.checkCsp, 'function');
  assert.deepEqual(rootEntry.HOST_KINDS, [
    'macos-wkwebview',
    'tauri-ipc',
    'ios-wkwebview',
    'android-webview',
    'browser',
  ]);
  assert.equal(typeof rootEntry.createMemoryBridge, 'function');
  assert.equal(typeof rootEntry.createMemoryHost, 'function');
});

test('bridge envelope and payload validation rejects invalid messages with E_BRIDGE_INVALID', () => {
  const validMsg: BridgeMessage = {
    v: BRIDGE_PROTOCOL_VERSION,
    id: 'm1',
    kind: 'request',
    type: 'loadDocument',
    payload: { documentId: 'doc-1' },
  };
  assert.deepEqual(validateBridgeMessage(validMsg), { ok: true, errors: [] });
  assert.deepEqual(assertValidBridgeEnvelope(validMsg), validMsg);

  for (const bad of [
    null,
    [],
    { ...validMsg, v: 2 },
    { ...validMsg, id: '' },
    { ...validMsg, kind: 'notification' },
    { ...validMsg, type: '' },
    { ...validMsg, extra: true },
    { ...validMsg, payload: {} },
    { ...validMsg, payload: { documentId: 'doc-1', extra: 1 } },
    { v: 1, id: 'm2', kind: 'request', type: 'recentLedger', payload: { extra: true } },
    { v: 1, id: 'm3', kind: 'request', type: 'saveDocument', payload: { documentId: 'doc-1' } },
    { v: 1, id: 'm4', kind: 'request', type: 'appData', payload: { op: 'put', key: '../bad', value: 'x' } },
    {
      v: 1,
      id: 'm5',
      kind: 'event',
      type: 'documentOpened',
      payload: {
        documentId: 'd',
        displayName: 'a.md',
        redactedPath: '/srv/notes/a.md',
        openedAt: '2026-12-05T10:00:00Z',
        via: 'space',
      },
    },
    {
      v: 1,
      id: 'm6',
      kind: 'response',
      type: 'loadDocument',
      payload: { text: 'ok', fingerprint: { mtimeMs: -1, byteSize: 2 } },
    },
    {
      v: 1,
      id: 'm7',
      kind: 'response',
      type: 'saveDocument',
      payload: { documentId: 'd', status: 'saved' },
    },
    {
      v: 1,
      id: 'm8',
      kind: 'response',
      type: 'appData',
      payload: { value: 123 },
    },
  ]) {
    assert.equal(validateBridgeMessage(bad).ok, false);
    assert.throws(
      () => assertValidBridgeEnvelope(bad),
      (err: Error & { code?: string }) => err.code === 'E_BRIDGE_INVALID',
    );
  }

  assert.throws(
    () => assertValidBridgePayload('event', 'documentOpened', { via: 'invalid-trigger' }),
    (err: Error & { code?: string }) => err.code === 'E_BRIDGE_INVALID',
  );
});

test('all 5 host kinds build working bidirectional transport adapters', async () => {
  assert.deepEqual(HOST_KINDS, ['macos-wkwebview', 'tauri-ipc', 'ios-wkwebview', 'android-webview', 'browser']);

  // 1. macOS WKWebView (via webkit.messageHandlers)
  let macShellRef!: HostBridgeTransport<'macos-wkwebview'>;
  let macHostRef!: HostBridgeTransport<'macos-wkwebview'>;
  macHostRef = createMacOSWKWebViewTransport({
    postMessage: (msg) => macShellRef.receive(msg),
  });
  macShellRef = createMacOSWKWebViewTransport({
    webkit: {
      messageHandlers: {
        fastmdBridge: {
          postMessage: (msg) => macHostRef.receive(msg),
        },
      },
    },
  });

  // 2. iOS WKWebView
  let iosShellRef!: HostBridgeTransport<'ios-wkwebview'>;
  let iosHostRef!: HostBridgeTransport<'ios-wkwebview'>;
  iosHostRef = createIOSWKWebViewTransport({ postMessage: (msg) => iosShellRef.receive(msg) });
  iosShellRef = createIOSWKWebViewTransport({ postMessage: (msg) => iosHostRef.receive(msg) });

  // 3. Tauri IPC (invoke -> host -> Tauri event channel -> listen)
  const tauriListeners = new Map<string, (ev: { payload: unknown }) => void>();
  const tauriHostTransport = createHostTransport({
    hostKind: 'tauri-ipc',
    invoke: async (_cmd, args) => {
      tauriListeners.get('fastmd://bridge-message')?.({ payload: args?.message });
      return undefined;
    },
  });
  const tauriShellTransport = createTauriIpcTransport({
    invoke: async (_cmd, args) => {
      await tauriHostTransport.receive(args?.message);
      return undefined;
    },
    listen: (eventName, handler) => {
      tauriListeners.set(eventName, handler);
      return () => tauriListeners.delete(eventName);
    },
  });

  // 4. Android WebView (JSON string boundary)
  let androidShellRef!: HostBridgeTransport<'android-webview'>;
  let androidHostRef!: HostBridgeTransport<'android-webview'>;
  const serializedStrings: string[] = [];
  androidHostRef = createAndroidWebViewTransport({
    postMessage: (json) => androidShellRef.receive(json),
  });
  androidShellRef = createAndroidWebViewTransport({
    bridgeObject: {
      postMessage: (json) => {
        assert.equal(typeof json, 'string');
        serializedStrings.push(json);
        void androidHostRef.receive(json);
      },
    },
  });

  // 5. Browser direct
  let browserShellRef!: HostBridgeTransport<'browser'>;
  let browserHostRef!: HostBridgeTransport<'browser'>;
  browserHostRef = createBrowserDirectTransport({ postMessage: (msg) => browserShellRef.receive(msg) });
  browserShellRef = createBrowserDirectTransport({
    target: { postMessage: (msg) => void browserHostRef.receive(msg) },
  });

  const pairs: Array<[HostKind, HostBridgeTransport, HostBridgeTransport]> = [
    ['macos-wkwebview', macShellRef, macHostRef],
    ['ios-wkwebview', iosShellRef, iosHostRef],
    ['tauri-ipc', tauriShellTransport, tauriHostTransport],
    ['android-webview', androidShellRef, androidHostRef],
    ['browser', browserShellRef, browserHostRef],
  ];

  for (const [kind, shellTransport, hostTransport] of pairs) {
    assert.equal(shellTransport.hostKind, kind);
    const shell = createTransportBridgeEndpoint(shellTransport);
    const host = createTransportBridgeEndpoint(hostTransport);

    host.handle('loadDocument', async ({ documentId }) => ({
      text: `# ${kind}: ${documentId}`,
      fingerprint: { mtimeMs: 100, byteSize: kind.length + documentId.length + 4 },
    }));

    const loaded = await shell.request('loadDocument', { documentId: 'guide.md' });
    assert.equal(loaded.text, `# ${kind}: guide.md`);

    const openedEvents: unknown[] = [];
    const offEvent = shell.on('documentOpened', (ev) => {
      openedEvents.push(ev);
    });
    const evPayload = {
      documentId: 'guide.md',
      displayName: 'guide.md',
      redactedPath: 'docs/guide.md',
      openedAt: '2026-12-09T12:00:00Z',
      via: 'picker' as const,
    };
    await host.emit('documentOpened', evPayload);
    assert.deepEqual(openedEvents, [evPayload]);

    offEvent();
    shell.dispose();
    host.dispose();
  }

  assert.ok(serializedStrings.length >= 1);

  // Android transport rejects malformed JSON strings with E_BRIDGE_INVALID
  const androidCheck = createAndroidWebViewTransport({ postMessage: () => {} });
  await assertRejectsCode(() => androidCheck.receive('{not valid json'), 'E_BRIDGE_INVALID', 'android malformed json');

  // Tauri direct invoke returning a BridgeMessage response synchronously
  const tauriDirect = createTransportBridgeEndpoint(
    createTauriIpcTransport({
      invoke: async (_cmd, args) => {
        const msg = args?.message as BridgeMessage;
        return {
          v: 1,
          id: msg.id,
          kind: 'response',
          type: msg.type,
          payload: { entries: [] },
        };
      },
    }),
  );
  assert.deepEqual(await tauriDirect.request('recentLedger', {}), { entries: [] });
  tauriDirect.dispose();
});

test('createMemoryBridge validates requests, responses, events, and unsubscribes cleanly across all host kinds', async () => {
  for (const hostKind of HOST_KINDS) {
    const { shell, host, dispose } = createMemoryBridge({ hostKind });
    const offHandle = host.handle('loadDocument', async ({ documentId }) => ({
      text: `content(${documentId})`,
      fingerprint: { mtimeMs: 10, byteSize: 10 + documentId.length },
    }));
    const res = await shell.request('loadDocument', { documentId: 'readme' });
    assert.equal(res.text, 'content(readme)');

    // Invalid handler response rejects with E_BRIDGE_INVALID
    host.handle('loadDocument', async () => ({ text: 42 as unknown as string, fingerprint: { mtimeMs: 1, byteSize: 1 } }));
    await assertRejectsCode(() => shell.request('loadDocument', { documentId: 'readme' }), 'E_BRIDGE_INVALID', 'bad handler response');

    // Invalid request payload rejects with E_BRIDGE_INVALID
    await assertRejectsCode(
      () => shell.request('saveDocument', { documentId: 'readme' } as unknown as { documentId: string; expectedFingerprint: { mtimeMs: number; byteSize: number }; edit: { startLine: number; endLine: number; lines: string[] } }),
      'E_BRIDGE_INVALID',
      'invalid saveDocument request',
    );

    // Bidirectional shell -> host event and host -> shell request
    const hostSeen: unknown[] = [];
    host.on('sourcePatch', (p) => {
      hostSeen.push(p);
    });
    await shell.emit('sourcePatch', { fenceIndex: 0, mallard: { view: 'split' } });
    assert.deepEqual(hostSeen, [{ fenceIndex: 0, mallard: { view: 'split' } }]);
    await assertRejectsCode(() => shell.emit('sourcePatch', { fenceIndex: -1 }), 'E_BRIDGE_INVALID', 'bad sourcePatch event');

    shell.handle('ping', (p) => ({ pong: p.value }));
    assert.deepEqual(await host.request('ping', { value: 7 }), { pong: 7 });

    // Unhandled request rejects with E_BRIDGE_NO_HANDLER
    await assertRejectsCode(() => shell.request('recentLedger', {}), 'E_BRIDGE_NO_HANDLER', 'unhandled recentLedger');

    offHandle();
    dispose();

    // Disposed endpoint rejects further requests with E_BRIDGE_DISPOSED
    await assertRejectsCode(() => shell.request('recentLedger', {}), 'E_BRIDGE_DISPOSED', 'disposed request');
  }
});

test('createMemoryHost handles load, save, conflict, byte limit, readOnly, appData, recents, and selection isolation', async () => {
  let clock = 1767225600000;
  const host = createMemoryHost({
    documents: {
      'alpha.md': ['# Alpha', '', 'Line 3', 'Line 4'].join('\n'),
      'beta.md': '# Beta',
    },
    now: () => clock,
  });

  const opened: Array<{ documentId: string; via: string }> = [];
  host.shell.on('documentOpened', (ev) => {
    opened.push({ documentId: ev.documentId, via: ev.via });
  });

  // Selection changes never touch files or emit events.
  host.selectionChanged(['alpha.md', 'beta.md']);
  host.selectionChanged([]);
  assert.equal(host.stats.fileReads, 0);
  assert.equal(host.stats.fileWrites, 0);
  assert.equal(opened.length, 0);

  // Open + load + save
  await host.openDocument('alpha.md', 'space');
  assert.deepEqual(opened, [{ documentId: 'alpha.md', via: 'space' }]);

  const loaded = await host.shell.request('loadDocument', { documentId: 'alpha.md' });
  assert.equal(host.stats.fileReads, 1);

  const edit = { startLine: 3, endLine: 4, lines: ['Updated line 3'] };
  const saved = await host.shell.request('saveDocument', {
    documentId: 'alpha.md',
    expectedFingerprint: loaded.fingerprint,
    edit,
  });
  assert.equal(saved.status, 'saved');
  assert.equal(host.stats.fileWrites, 1);
  assert.equal(host.readDisk('alpha.md'), '# Alpha\n\nUpdated line 3\nLine 4');

  // External write of identical byte length within the same wall-clock ms still triggers conflict.
  host.writeExternal('alpha.md', '# Alpha\n\nOther! line 3\nLine 4');
  const conflict = await host.shell.request('saveDocument', {
    documentId: 'alpha.md',
    expectedFingerprint: saved.fingerprint!,
    edit,
  });
  assert.equal(conflict.status, 'conflict');
  assert.equal(host.readDisk('alpha.md'), '# Alpha\n\nOther! line 3\nLine 4');

  // Oversized save (> 8 MiB) and unknown doc are rejected without touching disk.
  const latest = await host.shell.request('loadDocument', { documentId: 'beta.md' });
  const hugeLine = 'x'.repeat(8 * 1024 * 1024 + 10);
  const tooBig = await host.shell.request('saveDocument', {
    documentId: 'beta.md',
    expectedFingerprint: latest.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: [hugeLine] },
  });
  assert.equal(tooBig.status, 'rejected');
  assert.equal(host.readDisk('beta.md'), '# Beta');

  const missingSave = await host.shell.request('saveDocument', {
    documentId: 'ghost.md',
    expectedFingerprint: { mtimeMs: 1, byteSize: 1 },
    edit: { startLine: 1, endLine: 1, lines: ['hi'] },
  });
  assert.equal(missingSave.status, 'rejected');

  // AppData CRUD + listFiles
  await host.shell.request('appData', { op: 'put', key: 'history.v1', value: '["alpha.md"]' });
  assert.equal((await host.shell.request('appData', { op: 'get', key: 'history.v1' })).value, '["alpha.md"]');
  assert.deepEqual(host.listFiles(), ['alpha.md', 'appdata/history.v1', 'beta.md']);
  await host.shell.request('appData', { op: 'delete', key: 'history.v1' });
  assert.equal((await host.shell.request('appData', { op: 'get', key: 'history.v1' })).value, undefined);

  // Recent ledger reflects missing flag after external deletion
  await host.openDocument('beta.md', 'picker');
  host.deleteExternal('beta.md');
  const ledger = await host.shell.request('recentLedger', {});
  assert.deepEqual(
    ledger.entries.map((e) => [e.entryId, e.missing]),
    [
      ['beta.md', true],
      ['alpha.md', false],
    ],
  );

  // Read-only host rejects saves
  const roHost = createMemoryHost({ documents: { 'doc.md': 'hello' }, readOnly: true });
  const roDoc = await roHost.shell.request('loadDocument', { documentId: 'doc.md' });
  const roSave = await roHost.shell.request('saveDocument', {
    documentId: 'doc.md',
    expectedFingerprint: roDoc.fingerprint,
    edit: { startLine: 1, endLine: 2, lines: ['world'] },
  });
  assert.equal(roSave.status, 'rejected');
  assert.equal(roHost.readDisk('doc.md'), 'hello');
  await assertRejectsCode(() => roHost.openDocument('missing.md', 'space'), 'E_DOCUMENT_NOT_FOUND', 'open missing doc');
  await assertRejectsCode(() => roHost.shell.request('loadDocument', { documentId: 'missing.md' }), 'E_DOCUMENT_NOT_FOUND', 'load missing doc');
  roHost.dispose();

  const emptyHost = createMemoryHost();
  assert.deepEqual(emptyHost.listFiles(), []);
  emptyHost.dispose();
  host.dispose();
});
