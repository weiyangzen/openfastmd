import type {
  AppDataRequest,
  DiagramSourcePatch,
  DocumentEdit,
  DocumentOpened,
  Fingerprint,
  RecentLedger,
  SaveRequest,
  SaveResult,
} from '@fastmd/diagram-port';
import { validateWire } from '@fastmd/diagram-port';
import {
  createTauriIpcTransport,
  createTransportBridgeEndpoint,
} from '@fastmd/diagram-port/bridge';
import type {
  AppDataResponse,
  BridgeEndpoint,
  LoadDocumentResponse,
  TauriInvokeFn,
  TauriListenFn,
} from '@fastmd/diagram-port/bridge';
import { createHostClient, HOST_CAPABILITIES } from '@fastmd/ui-host';
import type { HostCapability, HostClient } from '@fastmd/ui-host';

export { HOST_CAPABILITIES };
export type { HostCapability, HostClient, TauriInvokeFn, TauriListenFn };

export const TAURI_BRIDGE_COMMAND = 'fastmd_bridge_message' as const;
export const TAURI_BRIDGE_EVENT = 'fastmd://bridge-message' as const;
export const SHELL_STATE_EVENT = 'fastmd://shell-state' as const;
export const HOST_CAPABILITIES_EVENT = 'fastmd://host-capabilities' as const;
export const CLOSE_REQUESTED_EVENT = 'fastmd://close-requested' as const;

export interface TauriShellState {
  documentId?: string | null;
  documentTitle: string;
  markdown: string;
  fingerprint?: Fingerprint | null;
  contentBaseUrl?: string | null;
  sourceDocumentPath?: string | null;
  widthTiers: number[];
  selectedWidthTierIndex: number;
  backgroundMode: 'white' | 'black';
  pinned?: boolean;
}

export interface TauriHostCapabilities {
  platformId: string;
  runtimeMode: 'desktop' | 'fallback';
  previewWindowPositioning: boolean;
  globalShortcutRegistered: boolean;
  closeOnBlurEnabled: boolean;
  canPersistPreviewEdits: boolean;
  windowDragSupported: boolean;
}

export interface TauriBootstrapPayload {
  shellState: TauriShellState;
  hostCapabilities: TauriHostCapabilities;
}

export interface TauriHostOptions {
  invoke: TauriInvokeFn;
  listen?: TauriListenFn;
  command?: string;
  eventName?: string;
}

export interface ApplyDiagramPatchInput {
  documentId: string;
  expectedFingerprint: Fingerprint;
  patch: DiagramSourcePatch;
}

export interface TauriHostClient {
  readonly capabilities: readonly HostCapability[];
  readonly endpoint: BridgeEndpoint;
  readonly client: HostClient;
  loadDocument(documentId: string): Promise<LoadDocumentResponse>;
  saveDocument(request: SaveRequest): Promise<SaveResult>;
  saveEdit(
    documentId: string,
    expectedFingerprint: Fingerprint,
    edit: DocumentEdit,
  ): Promise<SaveResult>;
  applyDiagramPatch(input: ApplyDiagramPatchInput): Promise<SaveResult>;
  appData(request: AppDataRequest): Promise<AppDataResponse>;
  recentLedger(): Promise<RecentLedger>;
  onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void;
  bootstrapShell(): Promise<TauriBootstrapPayload>;
  setEditingState(editing: boolean): Promise<void>;
  adjustWidthTier(delta: number): Promise<TauriShellState | null>;
  toggleBackgroundMode(): Promise<TauriShellState | null>;
  requestPreviewClose(reason: string): Promise<void>;
  startPreviewWindowDrag(): Promise<void>;
  onShellState(listener: (state: TauriShellState) => void): Promise<() => void>;
  onHostCapabilities(listener: (caps: TauriHostCapabilities) => void): Promise<() => void>;
  onCloseRequested(listener: (req: { reason: string }) => void): Promise<() => void>;
  dispose(): void;
}

export function createTauriHost(options: TauriHostOptions): TauriHostClient {
  if (!options || typeof options.invoke !== 'function') {
    throw new TypeError('createTauriHost requires an invoke function.');
  }

  const transport = createTauriIpcTransport({
    invoke: options.invoke,
    listen: options.listen,
    command: options.command ?? TAURI_BRIDGE_COMMAND,
    eventName: options.eventName ?? TAURI_BRIDGE_EVENT,
  });
  const endpoint = createTransportBridgeEndpoint(transport);
  const client = createHostClient(endpoint);
  const unlisteners: Array<() => void> = [];
  let disposed = false;

  const subscribe = async <T>(
    event: string,
    listener: (payload: T) => void,
  ): Promise<() => void> => {
    if (!options.listen || disposed) {
      return () => {};
    }
    const stop = await options.listen(event, (ev) => {
      if (disposed) return;
      const payload =
        ev && typeof ev === 'object' && 'payload' in ev
          ? (ev as { payload: T }).payload
          : (ev as T);
      listener(payload);
    });
    if (disposed) {
      stop();
      return () => {};
    }
    unlisteners.push(stop);
    return stop;
  };

  return {
    capabilities: client.capabilities,
    endpoint,
    client,
    loadDocument(documentId: string): Promise<LoadDocumentResponse> {
      return client.loadDocument(documentId);
    },
    saveDocument(request: SaveRequest): Promise<SaveResult> {
      return client.saveDocument(request);
    },
    saveEdit(
      documentId: string,
      expectedFingerprint: Fingerprint,
      edit: DocumentEdit,
    ): Promise<SaveResult> {
      return client.saveDocument({ documentId, expectedFingerprint, edit });
    },
    async applyDiagramPatch(input: ApplyDiagramPatchInput): Promise<SaveResult> {
      const check = validateWire('sourcePatch', input.patch);
      if (!check.ok) {
        throw new Error(`Invalid sourcePatch: ${check.errors.join('; ')}`);
      }
      const fpCheck = validateWire('fingerprint', input.expectedFingerprint);
      if (!fpCheck.ok) {
        throw new Error(`Invalid expectedFingerprint: ${fpCheck.errors.join('; ')}`);
      }
      return (await options.invoke('apply_diagram_patch', {
        documentId: input.documentId,
        expectedFingerprint: input.expectedFingerprint,
        patch: input.patch,
      })) as SaveResult;
    },
    appData(request: AppDataRequest): Promise<AppDataResponse> {
      return client.appData(request);
    },
    recentLedger(): Promise<RecentLedger> {
      return client.recentLedger();
    },
    onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void {
      return client.onDocumentOpened(listener);
    },
    async bootstrapShell(): Promise<TauriBootstrapPayload> {
      return (await options.invoke('bootstrap_shell')) as TauriBootstrapPayload;
    },
    async setEditingState(editing: boolean): Promise<void> {
      await options.invoke('set_editing_state', { editing });
    },
    async adjustWidthTier(delta: number): Promise<TauriShellState | null> {
      return (await options.invoke('adjust_width_tier', { delta })) as TauriShellState | null;
    },
    async toggleBackgroundMode(): Promise<TauriShellState | null> {
      return (await options.invoke('toggle_background_mode')) as TauriShellState | null;
    },
    async requestPreviewClose(reason: string): Promise<void> {
      await options.invoke('request_preview_close', { reason });
    },
    async startPreviewWindowDrag(): Promise<void> {
      await options.invoke('start_preview_window_drag');
    },
    onShellState(listener: (state: TauriShellState) => void): Promise<() => void> {
      return subscribe(SHELL_STATE_EVENT, listener);
    },
    onHostCapabilities(listener: (caps: TauriHostCapabilities) => void): Promise<() => void> {
      return subscribe(HOST_CAPABILITIES_EVENT, listener);
    },
    onCloseRequested(listener: (req: { reason: string }) => void): Promise<() => void> {
      return subscribe(CLOSE_REQUESTED_EVENT, listener);
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      endpoint.dispose();
      for (const stop of unlisteners.splice(0)) {
        stop();
      }
    },
  };
}
