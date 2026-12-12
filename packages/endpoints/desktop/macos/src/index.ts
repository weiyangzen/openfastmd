import { validateWire, WIRE_KINDS } from '@fastmd/diagram-port';
import type {
  AppDataRequest,
  BridgeMessage,
  DiagramSourcePatch,
  DocumentEdit,
  DocumentOpened,
  Fingerprint,
  RecentLedger,
  SaveRequest,
  SaveResult,
} from '@fastmd/diagram-port';
import {
  createCodedBridgeError,
  createMacOSWKWebViewTransport,
  createTransportBridgeEndpoint,
  HOST_KINDS,
  validateBridgeMessage,
} from '@fastmd/diagram-port/bridge';
import type {
  AppDataResponse,
  BridgeEndpoint,
  HostBridgeTransport,
  LoadDocumentResponse,
  WKWebViewLike,
  WKWebViewTransportOptions,
} from '@fastmd/diagram-port/bridge';
import { checkCsp, checkShellHtmlCsp, OFFLINE_CSP } from '@fastmd/diagram-port/shell';
import { createHostClient, HOST_CAPABILITIES } from '@fastmd/ui-host';
import type { HostCapability, HostClient } from '@fastmd/ui-host';

export { checkCsp, checkShellHtmlCsp, HOST_CAPABILITIES, OFFLINE_CSP, validateBridgeMessage, validateWire };
export type { HostCapability, HostClient, WKWebViewLike, WKWebViewTransportOptions };

export const MACOS_HOST_KIND = 'macos-wkwebview' as const;
export const MACOS_BRIDGE_CHANNEL = 'fastmdBridge' as const;
export const MACOS_LOCAL_ASSET_SCHEME = 'fastmd-local' as const;
export const MACOS_SHELL_SCHEME = 'fastmd-shell' as const;
export const MACOS_OFFLINE_CSP = OFFLINE_CSP;
export const MACOS_SHARED_TRIGGER_MUTEX_NAME = 'fastmd.trigger.v1' as const;

export interface TriggerMutexStatus {
  readonly mutexName: string;
  readonly acquired: boolean;
  readonly holderPid?: number;
  readonly holderBundleId?: string;
  readonly holderProductName?: string;
}

export interface MacOSShellState {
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

export interface MacOSHostCapabilities {
  platformId: 'macos';
  runtimeMode: 'desktop';
  previewWindowPositioning: true;
  globalShortcutRegistered: boolean;
  closeOnBlurEnabled: true;
  canPersistPreviewEdits: boolean;
  windowDragSupported: true;
  triggerMutex?: TriggerMutexStatus;
}

export interface MacOSHostDescriptor {
  readonly hostKind: typeof MACOS_HOST_KIND;
  readonly channel: string;
  readonly localAssetScheme: typeof MACOS_LOCAL_ASSET_SCHEME;
  readonly shellScheme: typeof MACOS_SHELL_SCHEME;
  readonly csp: string;
  readonly capabilities: readonly HostCapability[];
  readonly wireKinds: readonly string[];
  readonly sharedTriggerMutexName: typeof MACOS_SHARED_TRIGGER_MUTEX_NAME;
}

export interface ApplyDiagramPatchInput {
  documentId: string;
  expectedFingerprint: Fingerprint;
  patch: DiagramSourcePatch;
}

export interface MacOSHostOptions extends WKWebViewTransportOptions {
  readonly invokeHostCommand?: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
}

export interface MacOSHostClient {
  readonly descriptor: MacOSHostDescriptor;
  readonly capabilities: readonly HostCapability[];
  readonly hostKind: typeof MACOS_HOST_KIND;
  readonly transport: HostBridgeTransport<'macos-wkwebview'>;
  readonly endpoint: BridgeEndpoint & { dispose(): void };
  readonly client: HostClient;
  receive(raw: unknown): Promise<void>;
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
  triggerMutexStatus(): Promise<TriggerMutexStatus>;
  setEditingState(editing: boolean): Promise<void>;
  requestPreviewClose(reason: string): Promise<void>;
  adjustWidthTier(delta: number): Promise<MacOSShellState | null>;
  toggleBackgroundMode(): Promise<MacOSShellState | null>;
  setPinned(pinned: boolean): Promise<MacOSShellState | null>;
  dispose(): void;
}

export function createMacOSHostDescriptor(
  options: { channel?: string } = {},
): MacOSHostDescriptor {
  if (!HOST_KINDS.includes(MACOS_HOST_KIND)) {
    throw createCodedBridgeError('E_UNSUPPORTED_HOST', `Missing ${MACOS_HOST_KIND} in HOST_KINDS.`);
  }
  const cspCheck = checkCsp(MACOS_OFFLINE_CSP);
  if (!cspCheck.ok) {
    throw createCodedBridgeError('E_OFFLINE_CSP_VIOLATION', cspCheck.violations.join('; '));
  }
  return Object.freeze({
    hostKind: MACOS_HOST_KIND,
    channel: options.channel ?? MACOS_BRIDGE_CHANNEL,
    localAssetScheme: MACOS_LOCAL_ASSET_SCHEME,
    shellScheme: MACOS_SHELL_SCHEME,
    csp: MACOS_OFFLINE_CSP,
    capabilities: HOST_CAPABILITIES,
    wireKinds: WIRE_KINDS,
    sharedTriggerMutexName: MACOS_SHARED_TRIGGER_MUTEX_NAME,
  });
}

export function createMacOSHost(options: MacOSHostOptions = {}): MacOSHostClient {
  const descriptor = createMacOSHostDescriptor({ channel: options.channel });
  const transport = createMacOSWKWebViewTransport({
    channel: descriptor.channel,
    postMessage: options.postMessage,
    webkit: options.webkit,
  });
  const endpoint = createTransportBridgeEndpoint(transport);
  const client = createHostClient(endpoint);
  let disposed = false;

  const invokeCommand = async <T>(
    command: string,
    bridgeType: string,
    args: Record<string, unknown>,
  ): Promise<T> => {
    if (options.invokeHostCommand) {
      return (await options.invokeHostCommand(command, args)) as T;
    }
    return (await endpoint.request(bridgeType, args)) as unknown as T;
  };

  return {
    descriptor,
    capabilities: client.capabilities,
    hostKind: MACOS_HOST_KIND,
    transport,
    endpoint,
    client,
    receive(raw: unknown): Promise<void> {
      return transport.receive(raw);
    },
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
      if (!input || typeof input.documentId !== 'string' || input.documentId.length === 0) {
        throw createCodedBridgeError('E_BRIDGE_INVALID', 'applyDiagramPatch requires a non-empty documentId.');
      }
      const patchCheck = validateWire('sourcePatch', input.patch);
      if (!patchCheck.ok) {
        throw createCodedBridgeError('E_BRIDGE_INVALID', `Invalid sourcePatch: ${patchCheck.errors.join('; ')}`);
      }
      const fpCheck = validateWire('fingerprint', input.expectedFingerprint);
      if (!fpCheck.ok) {
        throw createCodedBridgeError('E_BRIDGE_INVALID', `Invalid expectedFingerprint: ${fpCheck.errors.join('; ')}`);
      }
      return invokeCommand<SaveResult>('apply_diagram_patch', 'applyDiagramPatch', {
        documentId: input.documentId,
        expectedFingerprint: input.expectedFingerprint,
        patch: input.patch,
      });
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
    async triggerMutexStatus(): Promise<TriggerMutexStatus> {
      return invokeCommand<TriggerMutexStatus>('trigger_mutex_status', 'triggerMutexStatus', {});
    },
    async setEditingState(editing: boolean): Promise<void> {
      if (options.invokeHostCommand) {
        await options.invokeHostCommand('set_editing_state', { editing });
        return;
      }
      await endpoint.emit('editingStateChanged', { editing });
    },
    async requestPreviewClose(reason: string): Promise<void> {
      if (options.invokeHostCommand) {
        await options.invokeHostCommand('request_preview_close', { reason });
        return;
      }
      await endpoint.emit('previewCloseRequested', { reason });
    },
    async adjustWidthTier(delta: number): Promise<MacOSShellState | null> {
      return invokeCommand<MacOSShellState | null>('adjust_width_tier', 'adjustWidthTier', { delta });
    },
    async toggleBackgroundMode(): Promise<MacOSShellState | null> {
      return invokeCommand<MacOSShellState | null>('toggle_background_mode', 'toggleBackgroundMode', {});
    },
    async setPinned(pinned: boolean): Promise<MacOSShellState | null> {
      return invokeCommand<MacOSShellState | null>('set_pinned', 'setPinned', { pinned });
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      endpoint.dispose();
    },
  };
}
