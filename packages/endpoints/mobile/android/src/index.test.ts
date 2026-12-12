import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAndroidWebViewTransport, createTransportBridgeEndpoint, HOST_KINDS } from '@fastmd/diagram-port/bridge';
import {
  ANDROID_ASSET_RENDERER_PREFIX,
  ANDROID_DIAGRAM_INTERACTIONS,
  ANDROID_DIAGRAM_INTERFACE,
  ANDROID_HOST_KIND,
  ANDROID_OFFLINE_CSP,
  checkCsp,
  checkShellHtmlCsp,
  createAndroidDiagramSubShellDescriptor,
  createAndroidWebViewDiagramBridge,
  createInitialAndroidDiagramViewState,
  extractDiagramFences,
  reduceAndroidDiagramViewState,
  renderAndroidDiagramSubShellHtml,
  validateBridgeMessage,
  validateWire,
} from './index.ts';

test('Android diagram descriptor enforces android-webview host kind, offline CSP, and read-only subset', () => {
  assert.equal(ANDROID_HOST_KIND, 'android-webview');
  assert.equal(ANDROID_DIAGRAM_INTERFACE, 'FastMDBridge');
  assert.ok(HOST_KINDS.includes(ANDROID_HOST_KIND));
  assert.deepEqual(ANDROID_DIAGRAM_INTERACTIONS, ['pinchZoom', 'treeFold', 'dualViewToggle']);
  assert.equal(checkCsp(ANDROID_OFFLINE_CSP).ok, true);

  const spec = createAndroidDiagramSubShellDescriptor();
  assert.equal(spec.hostKind, 'android-webview');
  assert.equal(spec.interfaceName, 'FastMDBridge');
  assert.equal(spec.assetRoot, ANDROID_ASSET_RENDERER_PREFIX);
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

test('renderAndroidDiagramSubShellHtml enforces offline CSP and blocks remote or escaping assets', () => {
  const html = renderAndroidDiagramSubShellHtml({
    title: 'Android Topology View',
    styleSrc: 'file:///android_asset/fastmd-renderers/diagram/theme.css',
    scriptSrc: 'file:///android_asset/fastmd-renderers/diagram/bundle.js',
  });
  assert.deepEqual(checkShellHtmlCsp(html), { ok: true, violations: [] });
  assert.ok(html.includes('file:///android_asset/fastmd-renderers/diagram/bundle.js'));

  assert.throws(
    () => renderAndroidDiagramSubShellHtml({ scriptSrc: 'https://cdn.example.com/mermaid.js' }),
    (err: Error & { code?: string }) => err.code === 'E_OFFLINE_ASSET_FORBIDDEN',
  );
  assert.throws(
    () => renderAndroidDiagramSubShellHtml({ scriptSrc: 'file:///android_asset/public/evil.js' }),
    (err: Error & { code?: string }) => err.code === 'E_OFFLINE_ASSET_FORBIDDEN',
  );
  assert.throws(
    () => renderAndroidDiagramSubShellHtml({ bodyHtml: '<img src="https://example.com/track.png">' }),
    (err: Error & { code?: string }) => err.code === 'E_OFFLINE_CSP_VIOLATION',
  );
});

test('read-only Android view state handles pinchZoom, treeFold, and dualViewToggle deterministically', () => {
  let state = createInitialAndroidDiagramViewState();
  assert.equal(state.zoomScale, 1);
  assert.deepEqual(state.collapsedNodeIds, []);
  assert.equal(state.dualViewMode, 'graph');

  state = reduceAndroidDiagramViewState(state, { type: 'pinchZoom', scale: 9.0 });
  assert.equal(state.zoomScale, 4.0);
  state = reduceAndroidDiagramViewState(state, { type: 'pinchZoom', scale: 0.2 });
  assert.equal(state.zoomScale, 0.5);
  state = reduceAndroidDiagramViewState(state, { type: 'pinchZoom', scale: 1.75 });
  assert.equal(state.zoomScale, 1.75);

  state = reduceAndroidDiagramViewState(state, { type: 'treeFold', nodeId: 'gate' });
  state = reduceAndroidDiagramViewState(state, { type: 'treeFold', nodeId: 'alpha' });
  assert.deepEqual(state.collapsedNodeIds, ['alpha', 'gate']);
  state = reduceAndroidDiagramViewState(state, { type: 'treeFold', nodeId: 'gate' });
  assert.deepEqual(state.collapsedNodeIds, ['alpha']);

  state = reduceAndroidDiagramViewState(state, { type: 'dualViewToggle' });
  assert.equal(state.dualViewMode, 'matrix');
  state = reduceAndroidDiagramViewState(state, { type: 'dualViewToggle' });
  assert.equal(state.dualViewMode, 'graph');
});

test('createAndroidWebViewDiagramBridge exchanges JSON wire messages and blocks write-back when readOnly', async () => {
  let hostEndpoint!: ReturnType<typeof createTransportBridgeEndpoint>;
  let shellBridge!: ReturnType<typeof createAndroidWebViewDiagramBridge>;
  const postedJsons: string[] = [];

  const hostTransport = createAndroidWebViewTransport({
    postMessage: (json) => shellBridge.transport.receive(json),
  });
  hostEndpoint = createTransportBridgeEndpoint(hostTransport);

  shellBridge = createAndroidWebViewDiagramBridge({
    bridgeObject: {
      postMessage: (json) => {
        postedJsons.push(json);
        return hostTransport.receive(json);
      },
    },
  });

  hostEndpoint.handle('loadDocument', ({ documentId }) => ({
    text: '~~~mallard\ntree TD\n  root "A"\n~~~\n\n```mermaid\nflowchart LR\n  a --> b\n```',
    fingerprint: { mtimeMs: 100, byteSize: 70 },
    documentId,
  }));

  const loaded = await shellBridge.request('loadDocument', { documentId: 'doc.md' });
  const fences = extractDiagramFences(loaded.text);
  assert.equal(fences.length, 2);
  assert.equal(fences[0].lang, 'mallard');
  assert.equal(fences[1].lang, 'mermaid');
  assert.ok(postedJsons.length >= 1);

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

  await assert.rejects(
    () => shellBridge.transport.receive('{not valid json'),
    (err: Error & { code?: string }) => err.code === 'E_BRIDGE_INVALID',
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
