import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BridgeMessage, Fingerprint, RecentLedger, SaveResult } from '@fastmd/diagram-port';
import { createMacOSWKWebViewTransport, createTransportBridgeEndpoint } from '@fastmd/diagram-port/bridge';
import {
  checkCsp, createMacOSHost, createMacOSHostDescriptor, HOST_CAPABILITIES,
  MACOS_BRIDGE_CHANNEL, MACOS_HOST_KIND, MACOS_LOCAL_ASSET_SCHEME,
  MACOS_OFFLINE_CSP, MACOS_SHARED_TRIGGER_MUTEX_NAME, MACOS_SHELL_SCHEME,
} from './index.ts';

function createHarness(options: { peerHoldsTrigger?: boolean } = {}) {
  let markdown = '# Heading\n\n```mallard\ntree TD\n  root "A"\n```\n';
  let fingerprint: Fingerprint = { mtimeMs: 1767225600000, byteSize: Buffer.byteLength(markdown) };
  let widthTierIndex = 0;
  let backgroundMode: 'white' | 'black' = 'white';
  let pinned = false;
  const appData = new Map<string, string>();
  const eventsSeen: BridgeMessage[] = [];
  const shellState = () => ({
    documentId: 'doc-1', documentTitle: 'heading.md', markdown, fingerprint,
    widthTiers: [560, 960, 1440, 1920], selectedWidthTierIndex: widthTierIndex, backgroundMode, pinned,
  });

  let hostTransport!: ReturnType<typeof createMacOSWKWebViewTransport>;
  const macHost = createMacOSHost({
    webkit: { messageHandlers: { [MACOS_BRIDGE_CHANNEL]: { postMessage: (m) => hostTransport.receive(m) } } },
  });
  hostTransport = createMacOSWKWebViewTransport({ postMessage: (m) => macHost.receive(m) });
  const hostEndpoint = createTransportBridgeEndpoint(hostTransport);

  const applyEdit = (docId: string, expected: Fingerprint, edit?: { startLine: number; endLine: number; lines: string[] }): SaveResult => {
    if (expected.mtimeMs !== fingerprint.mtimeMs || expected.byteSize !== fingerprint.byteSize) {
      return { documentId: docId, status: 'conflict', message: 'changed on disk' };
    }
    if (edit) {
      const lines = markdown.split('\n');
      lines.splice(edit.startLine - 1, edit.endLine - edit.startLine, ...edit.lines);
      markdown = lines.join('\n');
      fingerprint = { mtimeMs: fingerprint.mtimeMs + 1, byteSize: Buffer.byteLength(markdown) };
    }
    return { documentId: docId, status: 'saved', fingerprint };
  };

  hostEndpoint.handle('loadDocument', async ({ documentId }) => ({ documentId, text: markdown, fingerprint }));
  hostEndpoint.handle('saveDocument', async (req) =>
    applyEdit(req.documentId as string, req.expectedFingerprint as Fingerprint, req.edit as { startLine: number; endLine: number; lines: string[] }));
  hostEndpoint.handle('applyDiagramPatch', async (req) =>
    applyEdit(req.documentId as string, req.expectedFingerprint as Fingerprint, (req.patch as { source?: { startLine: number; endLine: number; lines: string[] } }).source));
  hostEndpoint.handle('appData', async (req) => {
    if (req.op === 'put' && typeof req.key === 'string' && typeof req.value === 'string') {
      appData.set(req.key, req.value);
      return { value: req.value, keys: [...appData.keys()].sort() };
    }
    if (req.op === 'get' && typeof req.key === 'string') {
      const value = appData.get(req.key);
      return value !== undefined ? { value } : {};
    }
    if (req.op === 'delete' && typeof req.key === 'string') {
      appData.delete(req.key);
      return { keys: [...appData.keys()].sort() };
    }
    appData.clear();
    return { keys: [] };
  });
  hostEndpoint.handle('recentLedger', async (): Promise<RecentLedger> => ({
    entries: [{ entryId: 'doc-1', displayName: 'heading.md', redactedPath: '~/notes/heading.md', lastOpenedAt: '2026-12-09T10:00:00Z', missing: false }],
  }));
  hostEndpoint.handle('triggerMutexStatus', async () => ({
    mutexName: MACOS_SHARED_TRIGGER_MUTEX_NAME,
    acquired: !options.peerHoldsTrigger,
    holderPid: options.peerHoldsTrigger ? 4242 : 1001,
    holderBundleId: options.peerHoldsTrigger ? 'org.example.peer.mac' : 'io.github.weiyangzen.openfastmd.mac',
  }));
  hostEndpoint.handle('adjustWidthTier', async ({ delta }) => {
    widthTierIndex = Math.max(0, Math.min(3, widthTierIndex + Number(delta)));
    return shellState();
  });
  hostEndpoint.handle('toggleBackgroundMode', async () => {
    backgroundMode = backgroundMode === 'white' ? 'black' : 'white';
    return shellState();
  });
  hostEndpoint.handle('setPinned', async (req) => {
    pinned = Boolean(req.pinned);
    return shellState();
  });
  hostEndpoint.on('editingStateChanged', (payload) => { eventsSeen.push({ v: 1, id: 'e', kind: 'event', type: 'editingStateChanged', payload }); });
  hostEndpoint.on('previewCloseRequested', (payload) => { eventsSeen.push({ v: 1, id: 'e', kind: 'event', type: 'previewCloseRequested', payload }); });

  return { macHost, hostEndpoint, eventsSeen, getMarkdown: () => markdown, dispose() { macHost.dispose(); hostEndpoint.dispose(); } };
}

test('createMacOSHostDescriptor declares macos-wkwebview, strict offline CSP, schemes, and shared mutex', () => {
  const desc = createMacOSHostDescriptor();
  assert.equal(desc.hostKind, MACOS_HOST_KIND);
  assert.equal(desc.channel, MACOS_BRIDGE_CHANNEL);
  assert.equal(desc.localAssetScheme, MACOS_LOCAL_ASSET_SCHEME);
  assert.equal(desc.shellScheme, MACOS_SHELL_SCHEME);
  assert.equal(desc.sharedTriggerMutexName, 'fastmd.trigger.v1');
  assert.deepEqual(desc.capabilities, HOST_CAPABILITIES);
  assert.equal(checkCsp(MACOS_OFFLINE_CSP).ok, true);
});

test('createMacOSHost executes load, save conflict check, diagram patch, appData, recentLedger, and events', async () => {
  const harness = createHarness();
  const { macHost, hostEndpoint } = harness;
  const opened: string[] = [];
  macHost.onDocumentOpened((ev) => { opened.push(`${ev.documentId}:${ev.redactedPath}:${ev.via}`); });

  await hostEndpoint.emit('documentOpened', {
    documentId: 'doc-1', displayName: 'heading.md', redactedPath: '~/notes/heading.md', openedAt: '2026-12-09T10:00:00Z', via: 'space',
  });
  assert.deepEqual(opened, ['doc-1:~/notes/heading.md:space']);

  const loaded = await macHost.loadDocument('doc-1');
  assert.equal(loaded.text.includes('# Heading'), true);

  const conflict = await macHost.saveEdit('doc-1', { mtimeMs: loaded.fingerprint.mtimeMs + 10, byteSize: loaded.fingerprint.byteSize }, { startLine: 1, endLine: 2, lines: ['# Stale'] });
  assert.equal(conflict.status, 'conflict');

  const patched = await macHost.applyDiagramPatch({
    documentId: 'doc-1', expectedFingerprint: loaded.fingerprint,
    patch: { fenceIndex: 0, source: { startLine: 5, endLine: 6, lines: ['  root "Updated"'] } },
  });
  assert.equal(patched.status, 'saved');
  assert.equal(harness.getMarkdown().includes('root "Updated"'), true);

  await assert.rejects(
    () => macHost.applyDiagramPatch({ documentId: 'doc-1', expectedFingerprint: loaded.fingerprint, patch: { fenceIndex: -1 } }),
    (err: Error & { code?: string }) => err.code === 'E_BRIDGE_INVALID',
  );

  await macHost.appData({ op: 'put', key: 'prefs.mode', value: 'black' });
  assert.equal((await macHost.appData({ op: 'get', key: 'prefs.mode' })).value, 'black');
  await macHost.appData({ op: 'clear' });
  assert.equal((await macHost.appData({ op: 'get', key: 'prefs.mode' })).value, undefined);

  const ledger = await macHost.recentLedger();
  assert.equal(ledger.entries.length, 1);
  assert.equal(ledger.entries[0].redactedPath.startsWith('/'), false);
  assert.equal((await macHost.adjustWidthTier(1))?.selectedWidthTierIndex, 1);
  assert.equal((await macHost.toggleBackgroundMode())?.backgroundMode, 'black');
  assert.equal((await macHost.setPinned(true))?.pinned, true);

  await macHost.setEditingState(true);
  await macHost.requestPreviewClose('escape');
  assert.equal(harness.eventsSeen.length, 2);
  harness.dispose();
});

test('createMacOSHost reports cross-edition trigger mutex ownership and rejects invalid inbound messages', async () => {
  const peerHeld = createHarness({ peerHoldsTrigger: true });
  const status = await peerHeld.macHost.triggerMutexStatus();
  assert.equal(status.acquired, false);
  assert.equal(status.holderBundleId, 'org.example.peer.mac');

  await assert.rejects(
    () => peerHeld.macHost.receive({ v: 2, id: 'bad', kind: 'request', type: 'loadDocument', payload: {} }),
    (err: Error & { code?: string }) => err.code === 'E_BRIDGE_INVALID',
  );
  peerHeld.dispose();
});
