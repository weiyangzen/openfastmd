import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { BridgeMessage, Fingerprint, RecentLedger, SaveResult } from '@fastmd/diagram-port';
import {
  CLOSE_REQUESTED_EVENT,
  createTauriHost,
  HOST_CAPABILITIES,
  SHELL_STATE_EVENT,
  TAURI_BRIDGE_COMMAND,
  TAURI_BRIDGE_EVENT,
} from './index.ts';

interface MockState {
  markdown: string;
  fingerprint: Fingerprint;
  editing: boolean;
  backgroundMode: 'white' | 'black';
  selectedWidthTierIndex: number;
  appData: Map<string, string>;
  listeners: Map<string, Set<(ev: { payload: unknown }) => void>>;
}

function createMockTauriHarness() {
  const state: MockState = {
    markdown: '# Diagram\n\n```mermaid\ngraph TD\nA-->B\n```\n',
    fingerprint: { mtimeMs: 1767225600000, byteSize: 43 },
    editing: false,
    backgroundMode: 'white',
    selectedWidthTierIndex: 0,
    appData: new Map(),
    listeners: new Map(),
  };

  const emit = (event: string, payload: unknown) => {
    for (const cb of state.listeners.get(event) ?? []) {
      cb({ payload });
    }
  };

  const listen = async (event: string, handler: (ev: { payload: unknown }) => void) => {
    if (!state.listeners.has(event)) state.listeners.set(event, new Set());
    state.listeners.get(event)!.add(handler);
    return () => {
      state.listeners.get(event)?.delete(handler);
    };
  };

  const invoke = async (command: string, args?: Record<string, unknown>): Promise<unknown> => {
    if (command === TAURI_BRIDGE_COMMAND) {
      const msg = args?.message as BridgeMessage;
      assert.equal(msg.v, 1);
      assert.equal(msg.kind, 'request');
      if (msg.type === 'loadDocument') {
        return {
          v: 1,
          id: msg.id,
          kind: 'response',
          type: 'loadDocument',
          payload: {
            documentId: msg.payload.documentId,
            text: state.markdown,
            fingerprint: state.fingerprint,
          },
        };
      }
      if (msg.type === 'saveDocument') {
        const expected = msg.payload.expectedFingerprint as Fingerprint;
        if (
          expected.mtimeMs !== state.fingerprint.mtimeMs ||
          expected.byteSize !== state.fingerprint.byteSize
        ) {
          return {
            v: 1,
            id: msg.id,
            kind: 'response',
            type: 'saveDocument',
            payload: {
              documentId: msg.payload.documentId,
              status: 'conflict',
              message: 'changed on disk',
            } satisfies SaveResult,
          };
        }
        const edit = msg.payload.edit as { startLine: number; endLine: number; lines: string[] };
        const lines = state.markdown.split('\n');
        lines.splice(edit.startLine - 1, edit.endLine - edit.startLine, ...edit.lines);
        state.markdown = lines.join('\n');
        state.fingerprint = {
          mtimeMs: state.fingerprint.mtimeMs + 1,
          byteSize: Buffer.byteLength(state.markdown),
        };
        return {
          v: 1,
          id: msg.id,
          kind: 'response',
          type: 'saveDocument',
          payload: {
            documentId: msg.payload.documentId,
            status: 'saved',
            fingerprint: state.fingerprint,
          } satisfies SaveResult,
        };
      }
      if (msg.type === 'appData') {
        const op = msg.payload.op as string;
        const key = msg.payload.key as string | undefined;
        if (op === 'put' && key) {
          state.appData.set(key, msg.payload.value as string);
          return { v: 1, id: msg.id, kind: 'response', type: 'appData', payload: { keys: [...state.appData.keys()] } };
        }
        if (op === 'get' && key) {
          const val = state.appData.get(key);
          return {
            v: 1,
            id: msg.id,
            kind: 'response',
            type: 'appData',
            payload: val !== undefined ? { value: val } : {},
          };
        }
      }
      if (msg.type === 'recentLedger') {
        const ledger: RecentLedger = {
          entries: [
            {
              entryId: 'doc-1',
              displayName: 'diagram.md',
              redactedPath: '~/notes/diagram.md',
              lastOpenedAt: '2026-12-05T10:00:00Z',
              missing: false,
            },
          ],
        };
        return { v: 1, id: msg.id, kind: 'response', type: 'recentLedger', payload: ledger };
      }
    }

    if (command === 'bootstrap_shell') {
      return {
        shellState: {
          documentId: 'doc-1',
          documentTitle: 'diagram.md',
          markdown: state.markdown,
          fingerprint: state.fingerprint,
          widthTiers: [560, 960, 1440, 1920],
          selectedWidthTierIndex: state.selectedWidthTierIndex,
          backgroundMode: state.backgroundMode,
        },
        hostCapabilities: {
          platformId: 'ubuntu',
          runtimeMode: 'desktop',
          previewWindowPositioning: true,
          globalShortcutRegistered: false,
          closeOnBlurEnabled: true,
          canPersistPreviewEdits: true,
          windowDragSupported: true,
        },
      };
    }

    if (command === 'apply_diagram_patch') {
      const patch = args?.patch as { fenceIndex: number; source?: { startLine: number; endLine: number; lines: string[] } };
      if (patch.source) {
        const lines = state.markdown.split('\n');
        lines.splice(patch.source.startLine - 1, patch.source.endLine - patch.source.startLine, ...patch.source.lines);
        state.markdown = lines.join('\n');
        state.fingerprint = { mtimeMs: state.fingerprint.mtimeMs + 1, byteSize: Buffer.byteLength(state.markdown) };
      }
      return { documentId: args?.documentId, status: 'saved', fingerprint: state.fingerprint };
    }

    if (command === 'toggle_background_mode') {
      state.backgroundMode = state.backgroundMode === 'white' ? 'black' : 'white';
      const next = {
        documentId: 'doc-1',
        documentTitle: 'diagram.md',
        markdown: state.markdown,
        widthTiers: [560, 960, 1440, 1920],
        selectedWidthTierIndex: state.selectedWidthTierIndex,
        backgroundMode: state.backgroundMode,
      };
      emit(SHELL_STATE_EVENT, next);
      return next;
    }

    if (command === 'request_preview_close') {
      emit(CLOSE_REQUESTED_EVENT, { reason: args?.reason ?? 'escape' });
      return undefined;
    }

    return undefined;
  };

  return { invoke, listen, emit, state };
}

test('createTauriHost bridges @fastmd/ui-host capabilities, diagram patch, and events over Tauri IPC', async () => {
  const harness = createMockTauriHarness();
  const host = createTauriHost({ invoke: harness.invoke, listen: harness.listen });
  assert.deepEqual(host.capabilities, HOST_CAPABILITIES);

  const openedEvents: string[] = [];
  host.onDocumentOpened((ev) => {
    openedEvents.push(`${ev.documentId}:${ev.via}`);
  });
  harness.emit(TAURI_BRIDGE_EVENT, {
    v: 1,
    id: 'evt-1',
    kind: 'event',
    type: 'documentOpened',
    payload: {
      documentId: 'doc-1',
      displayName: 'diagram.md',
      redactedPath: '~/notes/diagram.md',
      openedAt: '2026-12-05T10:00:00Z',
      via: 'explicit-path',
    },
  });
  assert.deepEqual(openedEvents, ['doc-1:explicit-path']);

  const loaded = await host.loadDocument('doc-1');
  assert.equal(loaded.text.includes('A-->B'), true);

  const stale = await host.saveEdit(
    'doc-1',
    { mtimeMs: loaded.fingerprint.mtimeMs + 9, byteSize: loaded.fingerprint.byteSize },
    { startLine: 5, endLine: 6, lines: ['A-->C'] },
  );
  assert.equal(stale.status, 'conflict');

  const patched = await host.applyDiagramPatch({
    documentId: 'doc-1',
    expectedFingerprint: loaded.fingerprint,
    patch: {
      fenceIndex: 0,
      source: { startLine: 5, endLine: 6, lines: ['A-->D'] },
    },
  });
  assert.equal(patched.status, 'saved');
  assert.equal(harness.state.markdown.includes('A-->D'), true);

  await host.appData({ op: 'put', key: 'theme.bg', value: 'black' });
  const got = await host.appData({ op: 'get', key: 'theme.bg' });
  assert.equal(got.value, 'black');

  const ledger = await host.recentLedger();
  assert.equal(ledger.entries.length, 1);

  const boot = await host.bootstrapShell();
  assert.equal(boot.shellState.documentTitle, 'diagram.md');

  const modes: string[] = [];
  await host.onShellState((s) => modes.push(s.backgroundMode));
  const closes: string[] = [];
  await host.onCloseRequested((c) => closes.push(c.reason));

  await host.toggleBackgroundMode();
  await host.requestPreviewClose('escape');
  assert.deepEqual(modes, ['black']);
  assert.deepEqual(closes, ['escape']);

  host.dispose();
});
