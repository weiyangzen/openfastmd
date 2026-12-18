import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type {
  AppDataRequest,
  ShellHost,
  ActionResult,
  ShellSession,
  DocumentEdit,
  DocumentOpened,
  Fingerprint,
  RecentLedger,
  RuntimeEntitlementStatus,
  SaveResult,
} from "@fastmd/diagram-port";
import {
  createAndroidWebViewTransport,
  createMacOSWKWebViewTransport,
  createTauriIpcTransport,
  createTransportBridgeEndpoint,
} from "@fastmd/diagram-port/bridge";
import type { AppDataResponse, BridgeEndpoint, LoadDocumentResponse } from "@fastmd/diagram-port/bridge";
import { createHostClient, HOST_CAPABILITIES } from "@fastmd/ui-host/reader";
import type { HostClient } from "@fastmd/ui-host/reader";
import type { BootstrapPayload, CloseReason, CloseRequest, HostCapabilities, ShellState } from "./types";

import {
  isShellSession,
  validShellRequest,
  validShellReply,
  type ShellCommand,
  type ShellFields,
  type ShellResponses,
} from "@fastmd/diagram-port/shell";

export { HOST_CAPABILITIES };

export const SHELL_STATE_EVENT = "fastmd://shell-state";
export const HOST_CAPABILITIES_EVENT = "fastmd://host-capabilities";
export const CLOSE_REQUESTED_EVENT = "fastmd://close-requested";

export interface ShellBridgeOptions {
  session?: Partial<ShellSession>;
  documentId?: string | null;
  endpoint?: BridgeEndpoint | null;
  client?: HostClient | null;
}

export interface ShellBridge extends ShellHost {
  readonly client: HostClient | null;
  readonly hasEndpoint: boolean;
  readonly session: ShellSession | null;
  configure(payload: Partial<ShellSession>, documentId?: string | null): void;
  acceptDelta(sessionId: string, revision: number, seq: number): boolean;
  readerReady(): Promise<boolean>;
  loadDocument(documentId: string): Promise<LoadDocumentResponse | null>;
  saveDocument(documentId: string, expectedFingerprint: Fingerprint, edit: DocumentEdit): Promise<SaveResult | null>;
  appData(request: AppDataRequest): Promise<AppDataResponse | null>;
  recentLedger(): Promise<RecentLedger | null>;
  onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void;
  setEditingState(editing: boolean, dirty?: boolean, saving?: boolean): Promise<void>;
  adjustWidthTier(delta: number): Promise<Partial<ShellState> | null>;
  toggleBackgroundMode(): Promise<Partial<ShellState> | null>;
  requestPreviewClose(reason: CloseReason): Promise<void>;
  startPreviewWindowDrag(): Promise<void>;
  getEntitlement(): Promise<RuntimeEntitlementStatus | null>;
  purchaseProduct(productId: string): Promise<RuntimeEntitlementStatus | null>;
  restorePurchases(): Promise<RuntimeEntitlementStatus | null>;
  exportPdf(html: string, suggestedName: string): Promise<boolean>;
  dispose(): void;
}

export function isTauriRuntime(): boolean {
  return typeof window !== "undefined" && ("__TAURI_INTERNALS__" in window || "__TAURI__" in window);
}

export function isMacOSWKWebViewRuntime(channel = "fastmdBridge"): boolean {
  return typeof window !== "undefined" && Boolean(window.webkit?.messageHandlers?.[channel]);
}

async function safeTauriInvoke<T>(command: string, args?: Record<string, unknown>): Promise<T | null> {
  if (!isTauriRuntime()) {
    return null;
  }
  try {
    return await invoke<T>(command, args);
  } catch {
    return null;
  }
}

export async function bootstrapShell(): Promise<BootstrapPayload | null> {
  if (!isTauriRuntime()) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const data = await Promise.race([
      safeTauriInvoke<BootstrapPayload>("bootstrap_shell"),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), 10000);
      }),
    ]);
    if (!data?.shellState || !data.hostCapabilities || typeof data.shellState.markdown !== "string") return null;
    return data.shellVersion === undefined || isShellSession(data) ? data : null;
  } finally {
    clearTimeout(timer);
  }
}

export async function listenToShellState(callback: (payload: ShellState) => void): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<ShellState>(SHELL_STATE_EVENT, (event) => {
    callback(event.payload);
  });
}

export async function listenToHostCapabilities(callback: (payload: HostCapabilities) => void): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }
  return listen<HostCapabilities>(HOST_CAPABILITIES_EVENT, (event) => {
    callback(event.payload);
  });
}

export async function listenToCloseRequests(callback: (payload: CloseRequest) => void): Promise<() => void> {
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

  let session: ShellSession | null = isShellSession(options.session) ? { ...options.session } : null;
  let currentDocument = options.documentId;
  let disposed = false;
  const request = async <K extends ShellCommand>(
    command: K,
    fields: ShellFields[K],
  ): Promise<ActionResult<ShellResponses[K]>> => {
    if (!session || disposed || !isTauriRuntime()) return { ok: false, code: "unavailable" };
    const owner = session;
    const revision = owner.revision;
    const id = crypto.randomUUID();
    const dto = { v: 2, id, sessionId: owner.sessionId, revision, ...fields };
    if (!validShellRequest(command, dto)) return { ok: false, code: "invalid" };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reply = await Promise.race([
        invoke(command, { request: dto }),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error("Host timeout")), 10000);
        }),
      ]);
      if (disposed || owner !== session || revision !== owner.revision) return { ok: false, code: "stale" };
      if (!validShellReply(command, id, reply)) return { ok: false, code: "invalid" };
      if (reply.ok === false) {
        const codes = {
          CANCELLED: "cancelled",
          STALE: "stale",
          UNSUPPORTED: "unavailable",
          CONFLICT: "conflict",
          OUTSIDE_ROOT: "denied",
          GRANT_REQUIRED: "denied",
          TOO_LARGE: "tooLarge",
          INVALID: "invalid",
        } as const;
        return { ok: false, code: codes[reply.code as keyof typeof codes] ?? "io" };
      }
      const value = reply.value;
      if ("seq" in value) {
        if (value.seq < session.seq || (value.seq === session.seq && command !== "reader_ready"))
          return { ok: false, code: "stale" };
        session.seq = value.seq;
      }
      return { ok: true, value };
    } catch {
      return { ok: false, code: "io" };
    } finally {
      clearTimeout(timer);
    }
  };
  return {
    get session() {
      return session;
    },
    configure(payload, id) {
      session = isShellSession(payload) ? { ...payload } : null;
      currentDocument = id;
    },
    acceptDelta(id, revision, seq) {
      if (
        !session ||
        session.sessionId !== id ||
        !Number.isSafeInteger(seq) ||
        seq !== session.seq + 1 ||
        !Number.isSafeInteger(revision) ||
        revision < session.revision
      )
        return false;
      session.revision = revision;
      session.seq = seq;
      return true;
    },
    async readerReady() {
      if (!session) return true;
      const r = await request("reader_ready", { seq: session.seq });
      return r.ok && r.value.accepted;
    },
    async setPinned(pinned) {
      if (!session?.capabilities.canPin) return { ok: false, code: "unavailable" };
      return request("set_pinned", { pinned });
    },
    async openNestedMarkdown(rawHref, documentId = currentDocument ?? "") {
      if (!session?.capabilities.canOpenNested) return { ok: false, code: "unavailable" };
      if (currentDocument && currentDocument !== documentId) return { ok: false, code: "stale" };
      return request("open_nested_markdown", { documentId, rawHref });
    },
    async saveCopy(file, revision, signal) {
      if (!session?.capabilities.canSaveCopy) return { ok: false, code: "unavailable" };
      if (file.bytes.length > 33554432) return { ok: false, code: "tooLarge" };
      const ticket = crypto.randomUUID(),
        owner = session;
      for (let offset = 0; offset < file.bytes.length || !offset; offset += 262144) {
        if (signal.aborted) return { ok: false, code: "cancelled" };
        if (owner !== session || revision !== owner.revision) return { ok: false, code: "stale" };
        const final = offset + 262144 >= file.bytes.length;
        const reply = await request("save_copy", {
          ticket,
          offset,
          final,
          bytes: Array.from(file.bytes.subarray(offset, offset + 262144)),
          suggestedName: file.suggestedName,
          mediaType: file.mediaType,
        });
        if (reply.ok === false) return reply;
        if (reply.value.outcome === "cancelled") return { ok: false, code: "cancelled" };
        if (reply.value.outcome !== (final ? "saved" : "staged")) return { ok: false, code: "invalid" };
      }
      return { ok: true, value: undefined };
    },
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
    async setEditingState(editing: boolean, dirty?: boolean, saving?: boolean): Promise<void> {
      if (session) {
        await request("set_editing_state", { editing, dirty: dirty ?? editing, saving: saving ?? false });
        return;
      }
      await emitOrInvoke("editingStateChanged", "set_editing_state", { editing });
    },
    async adjustWidthTier(delta: number): Promise<Partial<ShellState> | null> {
      if (session) {
        if (!session.capabilities.canResize || (delta !== 1 && delta !== -1)) return null;
        const r = await request("adjust_width_tier", { delta });
        return r.ok ? r.value : null;
      }
      return safeTauriInvoke<ShellState>("adjust_width_tier", { delta });
    },
    async toggleBackgroundMode(): Promise<Partial<ShellState> | null> {
      if (session) {
        const r = await request("toggle_background_mode", {});
        return r.ok ? r.value : null;
      }
      return safeTauriInvoke<ShellState>("toggle_background_mode");
    },
    async requestPreviewClose(reason: CloseReason): Promise<void> {
      if (session) {
        await request("request_preview_close", { reason });
        return;
      }
      await emitOrInvoke("previewCloseRequested", "request_preview_close", { reason });
    },
    async startPreviewWindowDrag(): Promise<void> {
      await safeTauriInvoke("start_preview_window_drag");
    },
    async getEntitlement(): Promise<RuntimeEntitlementStatus | null> {
      return safeTauriInvoke<RuntimeEntitlementStatus>("get_entitlement");
    },
    async purchaseProduct(productId: string): Promise<RuntimeEntitlementStatus | null> {
      return safeTauriInvoke<RuntimeEntitlementStatus>("purchase_product", { productId });
    },
    async restorePurchases(): Promise<RuntimeEntitlementStatus | null> {
      return safeTauriInvoke<RuntimeEntitlementStatus>("restore_purchases");
    },
    async exportPdf(html: string, suggestedName: string): Promise<boolean> {
      const res = await safeTauriInvoke<{ ok?: boolean }>("export_pdf", { html, suggestedName });
      return Boolean(res?.ok);
    },
    dispose(): void {
      disposed = true;
      ownedEndpoint?.dispose?.();
      ownedEndpoint = null;
    },
  };
}
