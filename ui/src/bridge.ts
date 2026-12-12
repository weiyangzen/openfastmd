import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppDataRequest,
  DocumentEdit,
  DocumentOpened,
  Fingerprint,
  RecentLedger,
  SaveResult,
} from "@fastmd/diagram-port";
import {
  createAndroidWebViewTransport,
  createMacOSWKWebViewTransport,
  createTauriIpcTransport,
  createTransportBridgeEndpoint,
} from "@fastmd/diagram-port/bridge";
import type {
  AppDataResponse,
  BridgeEndpoint,
  LoadDocumentResponse,
} from "@fastmd/diagram-port/bridge";
import { createHostClient, HOST_CAPABILITIES } from "@fastmd/ui-host";
import type { HostClient } from "@fastmd/ui-host";
import type {
  BootstrapPayload,
  CloseReason,
  CloseRequest,
  HostCapabilities,
  ShellState,
} from "./types";

export { HOST_CAPABILITIES };

export const SHELL_STATE_EVENT = "fastmd://shell-state";
export const HOST_CAPABILITIES_EVENT = "fastmd://host-capabilities";
export const CLOSE_REQUESTED_EVENT = "fastmd://close-requested";

export interface ShellBridgeOptions {
  endpoint?: BridgeEndpoint | null;
  client?: HostClient | null;
}

export interface ShellBridge {
  readonly client: HostClient | null;
  readonly hasEndpoint: boolean;
  loadDocument(documentId: string): Promise<LoadDocumentResponse | null>;
  saveDocument(
    documentId: string,
    expectedFingerprint: Fingerprint,
    edit: DocumentEdit,
  ): Promise<SaveResult | null>;
  appData(request: AppDataRequest): Promise<AppDataResponse | null>;
  recentLedger(): Promise<RecentLedger | null>;
  onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void;
  setEditingState(editing: boolean): Promise<void>;
  adjustWidthTier(delta: number): Promise<ShellState | null>;
  toggleBackgroundMode(): Promise<ShellState | null>;
  requestPreviewClose(reason: CloseReason): Promise<void>;
  startPreviewWindowDrag(): Promise<void>;
  dispose(): void;
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== "undefined" &&
    ("__TAURI_INTERNALS__" in window || "__TAURI__" in window)
  );
}

export function isMacOSWKWebViewRuntime(channel = "fastmdBridge"): boolean {
  return (
    typeof window !== "undefined" &&
    Boolean(window.webkit?.messageHandlers?.[channel])
  );
}

async function safeTauriInvoke<T>(
  command: string,
  args?: Record<string, unknown>,
): Promise<T | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    console.warn(`FastMD Tauri invoke failed for ${command}`, error);
    return null;
  }
}

export async function bootstrapShell(): Promise<BootstrapPayload | null> {
  return safeTauriInvoke<BootstrapPayload>("bootstrap_shell");
}

export async function listenToShellState(
  callback: (payload: ShellState) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<ShellState>(SHELL_STATE_EVENT, (event) => {
    callback(event.payload);
  });
}

export async function listenToHostCapabilities(
  callback: (payload: HostCapabilities) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<HostCapabilities>(HOST_CAPABILITIES_EVENT, (event) => {
    callback(event.payload);
  });
}

export async function listenToCloseRequests(
  callback: (payload: CloseRequest) => void,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<CloseRequest>(CLOSE_REQUESTED_EVENT, (event) => {
    callback(event.payload);
  });
}

export function createShellBridge(options: ShellBridgeOptions = {}): ShellBridge {
  let ownedEndpoint: (BridgeEndpoint & { dispose?: () => void }) | null = null;
  let client: HostClient | null = options.client ?? null;

  if (!client && options.endpoint) {
    client = createHostClient(options.endpoint);
  } else if (!client && isTauriRuntime()) {
    const transport = createTauriIpcTransport({ invoke, listen });
    ownedEndpoint = createTransportBridgeEndpoint(transport);
    client = createHostClient(ownedEndpoint);
  } else if (!client && isMacOSWKWebViewRuntime()) {
    const transport = createMacOSWKWebViewTransport({ webkit: window.webkit });
    ownedEndpoint = createTransportBridgeEndpoint(transport);
    client = createHostClient(ownedEndpoint);
  } else if (!client && typeof window !== "undefined" && window.FastMDBridge) {
    const transport = createAndroidWebViewTransport({
      bridgeObject: window.FastMDBridge,
    });
    ownedEndpoint = createTransportBridgeEndpoint(transport);
    client = createHostClient(ownedEndpoint);
  }

  const emitOrInvoke = async (
    eventName: string,
    tauriCommand: string,
    payload: Record<string, unknown>,
  ): Promise<void> => {
    if (isTauriRuntime()) {
      await safeTauriInvoke(tauriCommand, payload);
      return;
    }
    if (client) {
      try {
        await client.endpoint.emit(eventName, payload);
      } catch {
        // Standalone or disconnected transports ignore auxiliary UI notifications.
      }
    }
  };

  return {
    client,
    hasEndpoint: client !== null,
    async loadDocument(documentId: string): Promise<LoadDocumentResponse | null> {
      if (!client) {
        return null;
      }
      return client.loadDocument(documentId);
    },
    async saveDocument(
      documentId: string,
      expectedFingerprint: Fingerprint,
      edit: DocumentEdit,
    ): Promise<SaveResult | null> {
      if (!client) {
        return null;
      }
      return client.saveDocument({
        documentId,
        expectedFingerprint,
        edit,
      });
    },
    async appData(request: AppDataRequest): Promise<AppDataResponse | null> {
      if (!client) {
        return null;
      }
      return client.appData(request);
    },
    async recentLedger(): Promise<RecentLedger | null> {
      if (!client) {
        return null;
      }
      return client.recentLedger();
    },
    onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void {
      if (!client) {
        return () => {};
      }
      return client.onDocumentOpened(listener);
    },
    async setEditingState(editing: boolean): Promise<void> {
      await emitOrInvoke("editingStateChanged", "set_editing_state", { editing });
    },
    async adjustWidthTier(delta: number): Promise<ShellState | null> {
      return safeTauriInvoke<ShellState>("adjust_width_tier", { delta });
    },
    async toggleBackgroundMode(): Promise<ShellState | null> {
      return safeTauriInvoke<ShellState>("toggle_background_mode");
    },
    async requestPreviewClose(reason: CloseReason): Promise<void> {
      await emitOrInvoke("previewCloseRequested", "request_preview_close", { reason });
    },
    async startPreviewWindowDrag(): Promise<void> {
      await safeTauriInvoke("start_preview_window_drag");
    },
    dispose(): void {
      ownedEndpoint?.dispose?.();
      ownedEndpoint = null;
    },
  };
}
