import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTransportBridgeEndpoint, createIOSWKWebViewTransport, HOST_KINDS } from '@fastmd/diagram-port/bridge';
import {
  checkCsp,
  checkShellHtmlCsp,
  createInitialIOSDiagramViewState,
  createIOSDiagramSubShellDescriptor,
  createIOSWKWebViewDiagramBridge,
  extractDiagramFences,
  IOS_DIAGRAM_INTERACTIONS,
  IOS_HOST_KIND,
  IOS_OFFLINE_CSP,
  reduceIOSDiagramViewState,
  renderIOSDiagramSubShellHtml,
  validateBridgeMessage,
  validateWire,
} from './index.ts';

test('iOS diagram descriptor enforces ios-wkwebview host kind, offline CSP, and read-only subset', () => {
  assert.equal(IOS_HOST_KIND, 'ios-wkwebview');
  assert.ok(HOST_KINDS.includes(IOS_HOST_KIND));
  assert.deepEqual(IOS_DIAGRAM_INTERACTIONS, ['pinchZoom', 'treeFold', 'dualViewToggle']);
  assert.equal(checkCsp(IOS_OFFLINE_CSP).ok, true);

  const spec = createIOSDiagramSubShellDescriptor();
  assert.equal(spec.hostKind, 'ios-wkwebview');
  assert.equal(spec.allowsNetwork, false);
  assert.equal(spec.allowsExternalNavigation, false);
  assert.equal(spec.capabilities.readOnly, true);
  assert.equal(spec.capabilities.pinchZoom, true);
  assert.equal(spec.capabilities.treeFold, true);
  assert.equal(spec.capabilities.dualViewToggle, true);
  assert.equal(spec.capabilities.dragWriteBack, false);
  assert.equal(spec.capabilities.networkRequestsAllowed, 0);
  assert.deepEqual(spec.supportedDualViewModes, ['graph', 'matrix']);
});

test('renderIOSDiagramSubShellHtml produces strict offline CSP HTML and blocks remote assets', () => {
  const html = renderIOSDiagramSubShellHtml({
    title: 'Topology View',
    styleSrc: 'fastmd-local://bundle/diagram.css',
    scriptSrc: 'fastmd-local://bundle/diagram.js',
  });
  assert.deepEqual(checkShellHtmlCsp(html), { ok: true, violations: [] });
  assert.ok(html.includes('fastmd-local://bundle/diagram.js'));

  assert.throws(
    () => renderIOSDiagramSubShellHtml({ scriptSrc: 'https://cdn.example.com/mermaid.js' }),
    (err: Error & { code?: string }) => err.code === 'E_OFFLINE_ASSET_FORBIDDEN',
  );
  assert.throws(
    () => renderIOSDiagramSubShellHtml({ bodyHtml: '<img src="https://example.com/track.png">' }),
    (err: Error & { code?: string }) => err.code === 'E_OFFLINE_CSP_VIOLATION',
  );
});

test('read-only view state handles pinchZoom, treeFold, and dualViewToggle deterministically', () => {
  let state = createInitialIOSDiagramViewState();
  assert.equal(state.zoomScale, 1);
  assert.deepEqual(state.collapsedNodeIds, []);
  assert.equal(state.dualViewMode, 'graph');

  state = reduceIOSDiagramViewState(state, { type: 'pinchZoom', scale: 10 });
  assert.equal(state.zoomScale, 4.0);
  state = reduceIOSDiagramViewState(state, { type: 'pinchZoom', scale: 0.1 });
  assert.equal(state.zoomScale, 0.5);
  state = reduceIOSDiagramViewState(state, { type: 'pinchZoom', scale: 2.25 });
  assert.equal(state.zoomScale, 2.25);

  state = reduceIOSDiagramViewState(state, { type: 'treeFold', nodeId: 'plan' });
  state = reduceIOSDiagramViewState(state, { type: 'treeFold', nodeId: 'gate' });
  assert.deepEqual(state.collapsedNodeIds, ['gate', 'plan']);
  state = reduceIOSDiagramViewState(state, { type: 'treeFold', nodeId: 'plan' });
  assert.deepEqual(state.collapsedNodeIds, ['gate']);

  state = reduceIOSDiagramViewState(state, { type: 'dualViewToggle' });
  assert.equal(state.dualViewMode, 'matrix');
  state = reduceIOSDiagramViewState(state, { type: 'dualViewToggle' });
  assert.equal(state.dualViewMode, 'graph');
});

test('createIOSWKWebViewDiagramBridge exchanges valid wire messages and blocks write-back when readOnly', async () => {
  let hostEndpoint!: ReturnType<typeof createTransportBridgeEndpoint>;
  let shellBridge!: ReturnType<typeof createIOSWKWebViewDiagramBridge>;

  const hostTransport = createIOSWKWebViewTransport({
    postMessage: (msg) => shellBridge.transport.receive(msg),
  });
  hostEndpoint = createTransportBridgeEndpoint(hostTransport);

  shellBridge = createIOSWKWebViewDiagramBridge({
    webkit: {
      messageHandlers: {
        fastmdBridge: {
          postMessage: (msg) => hostTransport.receive(msg),
        },
      },
    },
  });

  hostEndpoint.handle('loadDocument', ({ documentId }) => ({
    text: '```mallard\ntree TD\n  root "A"\n```',
    fingerprint: { mtimeMs: 100, byteSize: 33 },
    documentId,
  }));

  const loaded = await shellBridge.request('loadDocument', { documentId: 'doc.md' });
  const fences = extractDiagramFences(loaded.text);
  assert.equal(fences.length, 1);
  assert.equal(fences[0].lang, 'mallard');

  await assert.rejects(
    () =>
      shellBridge.request('saveDocument', {
        documentId: 'doc.md',
        expectedFingerprint: loaded.fingerprint,
        edit: { startLine: 1, endLine: 2, lines: ['x'] },
      }),
    (err: Error & { code?: string }) => err.code === 'E_READ_ONLY',
  );

  await assert.rejects(
    () => shellBridge.emit('sourcePatch', { fenceIndex: 0, mallard: { view: 'matrix' } }),
    (err: Error & { code?: string }) => err.code === 'E_READ_ONLY',
  );

  assert.equal(validateWire('fingerprint', loaded.fingerprint).ok, true);
  assert.equal(
    validateBridgeMessage({
      v: 1,
      id: 'b1',
      kind: 'event',
      type: 'documentOpened',
      payload: {
        documentId: 'doc.md',
        displayName: 'doc.md',
        redactedPath: 'notes/doc.md',
        openedAt: '2026-12-09T00:00:00Z',
        via: 'picker',
      },
    }).ok,
    true,
  );

  shellBridge.dispose();
  hostEndpoint.dispose();
});
