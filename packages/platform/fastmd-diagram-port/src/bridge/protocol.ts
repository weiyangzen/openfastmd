import type {
  AppDataRequest,
  BridgeMessage,
  BridgeMessageKind,
  DocumentOpened,
  Fingerprint,
  RecentLedger,
  SaveRequest,
  SaveResult,
  WireKind,
  WireValidationResult,
} from '../port/types.ts';
import { validateWire } from '../port/wire.ts';

export const HOST_KINDS = Object.freeze([
  'macos-wkwebview',
  'tauri-ipc',
  'ios-wkwebview',
  'android-webview',
  'browser',
] as const);

export type HostKind = (typeof HOST_KINDS)[number];

export const BRIDGE_PROTOCOL_VERSION = 1 as const;

export const BRIDGE_REQUEST_TYPES = Object.freeze([
  'loadDocument',
  'saveDocument',
  'appData',
  'recentLedger',
] as const);

export type BridgeRequestType = (typeof BRIDGE_REQUEST_TYPES)[number];

export const BRIDGE_EVENT_TYPES = Object.freeze(['documentOpened'] as const);

export type BridgeEventType = (typeof BRIDGE_EVENT_TYPES)[number];

export interface LoadDocumentRequest {
  documentId: string;
}

export interface LoadDocumentResponse {
  text: string;
  fingerprint: Fingerprint;
  documentId?: string;
}

export interface AppDataResponse {
  value?: string;
  keys?: string[];
}

export type RecentLedgerRequest = Record<string, never>;

export interface BridgeRequestMap {
  loadDocument: { request: LoadDocumentRequest; response: LoadDocumentResponse };
  saveDocument: { request: SaveRequest; response: SaveResult };
  appData: { request: AppDataRequest; response: AppDataResponse };
  recentLedger: { request: RecentLedgerRequest; response: RecentLedger };
}

export interface BridgeEventMap {
  documentOpened: DocumentOpened;
}

export type BridgeRequestHandler<
  TReq extends Record<string, unknown> = Record<string, unknown>,
  TRes extends Record<string, unknown> = Record<string, unknown>,
> = (payload: TReq) => Promise<TRes> | TRes;

export type BridgeEventListener<
  TPayload extends Record<string, unknown> = Record<string, unknown>,
> = (payload: TPayload) => void | Promise<void>;

export interface BridgeEndpoint {
  request<K extends BridgeRequestType>(
    type: K,
    payload: BridgeRequestMap[K]['request'],
  ): Promise<BridgeRequestMap[K]['response']>;
  request(type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>>;
  handle<K extends BridgeRequestType>(
    type: K,
    handler: (
      payload: BridgeRequestMap[K]['request'],
    ) => Promise<BridgeRequestMap[K]['response']> | BridgeRequestMap[K]['response'],
  ): () => void;
  handle(type: string, handler: BridgeRequestHandler): () => void;
  emit<K extends BridgeEventType>(type: K, payload: BridgeEventMap[K]): Promise<void>;
  emit(type: string, payload: Record<string, unknown>): Promise<void>;
  on<K extends BridgeEventType>(
    type: K,
    listener: (payload: BridgeEventMap[K]) => void | Promise<void>,
  ): () => void;
  on(type: string, listener: BridgeEventListener): () => void;
}

export interface BridgeTransport {
  readonly hostKind: HostKind;
  send(message: BridgeMessage): Promise<void> | void;
  subscribe(listener: (message: BridgeMessage) => void | Promise<void>): () => void;
  dispose?(): void;
}

export interface HostBridgeTransport<K extends HostKind = HostKind> extends BridgeTransport {
  readonly hostKind: K;
  receive(raw: unknown): Promise<void>;
  dispose(): void;
}

export interface WKScriptMessageHandlerLike {
  postMessage(message: unknown): void | Promise<void>;
}

export interface WKWebViewLike {
  messageHandlers?: Record<string, WKScriptMessageHandlerLike | undefined>;
}

export interface WKWebViewTransportOptions {
  channel?: string;
  postMessage?: (message: BridgeMessage) => void | Promise<void>;
  webkit?: WKWebViewLike;
}

export interface TauriIpcTransportOptions {
  command?: string;
  eventName?: string;
  invoke: (command: string, args?: Record<string, unknown>) => Promise<unknown>;
  listen?: (
    event: string,
    handler: (event: { payload: unknown }) => void,
  ) => Promise<() => void> | (() => void);
}

export interface TauriIpcBridgeTransport extends HostBridgeTransport<'tauri-ipc'> {
  readonly command: string;
  readonly eventName: string;
  connect(): Promise<void>;
}

export interface AndroidBridgeObjectLike {
  postMessage(json: string): void | Promise<void>;
}

export interface AndroidWebViewTransportOptions {
  interfaceName?: string;
  postMessage?: (json: string) => void | Promise<void>;
  bridgeObject?: AndroidBridgeObjectLike;
}

export interface BrowserMessageTargetLike {
  postMessage(message: unknown): void;
}

export interface BrowserDirectTransportOptions {
  postMessage?: (message: BridgeMessage) => void | Promise<void>;
  target?: BrowserMessageTargetLike;
}

export type HostTransportConfig =
  | ({ hostKind: 'macos-wkwebview' } & WKWebViewTransportOptions)
  | ({ hostKind: 'ios-wkwebview' } & WKWebViewTransportOptions)
  | ({ hostKind: 'tauri-ipc' } & TauriIpcTransportOptions)
  | ({ hostKind: 'android-webview' } & AndroidWebViewTransportOptions)
  | ({ hostKind: 'browser' } & BrowserDirectTransportOptions);

interface SerializedBridgeError {
  code?: string;
  message: string;
}

const BRIDGE_ERROR_KEY = '__bridgeError';

const DIRECT_WIRE_EVENT_KINDS = new Set<WireKind>([
  'sourcePatch',
  'saveResult',
  'recentLedger',
  'documentOpened',
]);

const DIRECT_WIRE_REQUEST_KINDS = new Set<WireKind>([
  'sourcePatch',
  'saveRequest',
  'appDataRequest',
  'recentLedger',
  'documentEdit',
  'fingerprint',
]);

export function createBridgeInvalidError(message: string): Error & { code: 'E_BRIDGE_INVALID' } {
  const err = new Error(message) as Error & { code: 'E_BRIDGE_INVALID' };
  err.code = 'E_BRIDGE_INVALID';
  return err;
}

export function createCodedBridgeError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function cloneWireValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneWireValue(item)) as unknown as T;
  if (!isPlainObject(value)) return value;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value)) {
    const entry = value[key];
    if (entry === undefined) continue;
    Object.defineProperty(out, key, {
      value: cloneWireValue(entry),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out as T;
}

function validateAllowedKeys(
  obj: Record<string, unknown>,
  allowedKeys: readonly string[],
  path: string,
  errors: string[],
): void {
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(obj)) {
    if (!allowed.has(key)) errors.push(`${path}: unknown key "${key}"`);
  }
}

function isBridgeErrorEnvelopePayload(payload: Record<string, unknown>): payload is { __bridgeError: SerializedBridgeError } {
  const keys = Object.keys(payload);
  if (keys.length !== 1 || keys[0] !== BRIDGE_ERROR_KEY) return false;
  const inner = payload[BRIDGE_ERROR_KEY];
  if (!isPlainObject(inner)) return false;
  if (typeof inner.message !== 'string' || inner.message.length === 0) return false;
  if (inner.code !== undefined && typeof inner.code !== 'string') return false;
  return Object.keys(inner).every((k) => k === 'code' || k === 'message');
}

function validateLoadDocumentRequest(payload: Record<string, unknown>): WireValidationResult {
  const errors: string[] = [];
  validateAllowedKeys(payload, ['documentId'], 'loadDocument.request', errors);
  if (typeof payload.documentId !== 'string' || payload.documentId.length === 0) {
    errors.push('loadDocument.request.documentId: expected non-empty string');
  }
  return { ok: errors.length === 0, errors };
}

function validateLoadDocumentResponse(payload: Record<string, unknown>): WireValidationResult {
  const errors: string[] = [];
  validateAllowedKeys(payload, ['text', 'fingerprint', 'documentId'], 'loadDocument.response', errors);
  if (typeof payload.text !== 'string') {
    errors.push('loadDocument.response.text: expected string');
  }
  const fpRes = validateWire('fingerprint', payload.fingerprint);
  if (!fpRes.ok) errors.push(...fpRes.errors);
  if (payload.documentId !== undefined && (typeof payload.documentId !== 'string' || payload.documentId.length === 0)) {
    errors.push('loadDocument.response.documentId: expected non-empty string');
  }
  return { ok: errors.length === 0, errors };
}

function validateAppDataResponse(payload: Record<string, unknown>): WireValidationResult {
  const errors: string[] = [];
  validateAllowedKeys(payload, ['value', 'keys'], 'appData.response', errors);
  if (payload.value !== undefined && typeof payload.value !== 'string') {
    errors.push('appData.response.value: expected string');
  }
  if (payload.keys !== undefined) {
    if (!Array.isArray(payload.keys) || !payload.keys.every((k) => typeof k === 'string')) {
      errors.push('appData.response.keys: expected string[]');
    }
  }
  return { ok: errors.length === 0, errors };
}

function validateEmptyRequest(payload: Record<string, unknown>, name: string): WireValidationResult {
  const errors: string[] = [];
  validateAllowedKeys(payload, [], `${name}.request`, errors);
  return { ok: errors.length === 0, errors };
}

/** Validate the payload of a known request, response, or event type. */
export function validateBridgePayload(
  kind: BridgeMessageKind,
  type: string,
  payload: unknown,
): WireValidationResult {
  if (!isPlainObject(payload)) {
    return { ok: false, errors: [`${kind}:${type}.payload: expected plain object`] };
  }

  if (kind === 'request') {
    if (type === 'loadDocument') return validateLoadDocumentRequest(payload);
    if (type === 'saveDocument') return validateWire('saveRequest', payload);
    if (type === 'appData') return validateWire('appDataRequest', payload);
    if (type === 'recentLedger') return validateEmptyRequest(payload, 'recentLedger');
    if (DIRECT_WIRE_REQUEST_KINDS.has(type as WireKind)) return validateWire(type as WireKind, payload);
    return { ok: true, errors: [] };
  }

  if (kind === 'response') {
    if (isBridgeErrorEnvelopePayload(payload)) return { ok: true, errors: [] };
    if (type === 'loadDocument') return validateLoadDocumentResponse(payload);
    if (type === 'saveDocument') return validateWire('saveResult', payload);
    if (type === 'appData') return validateAppDataResponse(payload);
    if (type === 'recentLedger') return validateWire('recentLedger', payload);
    return { ok: true, errors: [] };
  }

  if (kind === 'event') {
    if (type === 'documentOpened') return validateWire('documentOpened', payload);
    if (DIRECT_WIRE_EVENT_KINDS.has(type as WireKind)) return validateWire(type as WireKind, payload);
    return { ok: true, errors: [] };
  }

  return { ok: false, errors: [`unknown bridge message kind: ${String(kind)}`] };
}

/** Validate a full `BridgeMessage` envelope and any known payload schema for its `(kind, type)`. */
export function validateBridgeMessage(message: unknown): WireValidationResult {
  const env = validateWire('bridgeMessage', message);
  if (!env.ok) return env;
  const msg = message as BridgeMessage;
  return validateBridgePayload(msg.kind, msg.type, msg.payload);
}

/** Assert payload validity or throw an Error with `err.code = 'E_BRIDGE_INVALID'`. */
export function assertValidBridgePayload(
  kind: BridgeMessageKind,
  type: string,
  payload: unknown,
): asserts payload is Record<string, unknown> {
  const res = validateBridgePayload(kind, type, payload);
  if (!res.ok) {
    throw createBridgeInvalidError(`Invalid bridge ${kind} payload for "${type}": ${res.errors.join('; ')}`);
  }
}

/** Assert full envelope and payload validity or throw an Error with `err.code = 'E_BRIDGE_INVALID'`. */
export function assertValidBridgeEnvelope(message: unknown): BridgeMessage {
  const res = validateBridgeMessage(message);
  if (!res.ok) {
    throw createBridgeInvalidError(`Invalid bridge message envelope: ${res.errors.join('; ')}`);
  }
  return message as BridgeMessage;
}

function parseInboundMessage(raw: unknown): BridgeMessage {
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    try {
      candidate = JSON.parse(raw);
    } catch (err) {
      throw createBridgeInvalidError(`Malformed bridge JSON payload: ${(err as Error).message}`);
    }
  }
  return assertValidBridgeEnvelope(candidate);
}

function createBaseHostTransport<K extends HostKind>(
  hostKind: K,
  deliverOutbound: (message: BridgeMessage) => Promise<void> | void,
  onDispose?: () => void,
): HostBridgeTransport<K> {
  const subscribers = new Set<(message: BridgeMessage) => void | Promise<void>>();
  let disposed = false;

  const ensureActive = (): void => {
    if (disposed) {
      throw createCodedBridgeError('E_BRIDGE_DISPOSED', `Bridge transport (${hostKind}) is disposed.`);
    }
  };

  return {
    hostKind,
    async send(message: BridgeMessage): Promise<void> {
      ensureActive();
      const validated = cloneWireValue(assertValidBridgeEnvelope(message));
      await deliverOutbound(validated);
    },
    subscribe(listener: (message: BridgeMessage) => void | Promise<void>): () => void {
      subscribers.add(listener);
      return () => {
        subscribers.delete(listener);
      };
    },
    async receive(raw: unknown): Promise<void> {
      if (disposed) return;
      const msg = cloneWireValue(parseInboundMessage(raw));
      for (const listener of [...subscribers]) {
        await listener(cloneWireValue(msg));
      }
    },
    dispose(): void {
      if (disposed) return;
      disposed = true;
      subscribers.clear();
      onDispose?.();
    },
  };
}

function createWKWebViewTransport<K extends 'macos-wkwebview' | 'ios-wkwebview'>(
  hostKind: K,
  options: WKWebViewTransportOptions,
): HostBridgeTransport<K> {
  const channel = options.channel ?? 'fastmdBridge';
  const postMessage =
    options.postMessage ??
    ((msg: BridgeMessage) => {
      const handler = options.webkit?.messageHandlers?.[channel];
      if (!handler) {
        throw createCodedBridgeError(
          'E_BRIDGE_UNAVAILABLE',
          `${hostKind} message handler "${channel}" is unavailable.`,
        );
      }
      return handler.postMessage(msg);
    });

  return createBaseHostTransport(hostKind, postMessage);
}

/** Create a transport adapter for macOS `WKWebView` (`WKScriptMessageHandler`). */
export function createMacOSWKWebViewTransport(
  options: WKWebViewTransportOptions,
): HostBridgeTransport<'macos-wkwebview'> {
  return createWKWebViewTransport('macos-wkwebview', options);
}

/** Create a transport adapter for iOS `WKWebView` (`WKScriptMessageHandler`). */
export function createIOSWKWebViewTransport(
  options: WKWebViewTransportOptions,
): HostBridgeTransport<'ios-wkwebview'> {
  return createWKWebViewTransport('ios-wkwebview', options);
}

/** Create a transport adapter for Tauri IPC (`invoke` + event `listen`). */
export function createTauriIpcTransport(options: TauriIpcTransportOptions): TauriIpcBridgeTransport {
  const command = options.command ?? 'fastmd_bridge_message';
  const eventName = options.eventName ?? 'fastmd://bridge-message';
  let unlistenFn: (() => void) | null = null;
  let connecting: Promise<void> | null = null;
  let disposed = false;

  const base = createBaseHostTransport(
    'tauri-ipc',
    async (msg) => {
      const reply = await options.invoke(command, { message: msg });
      if (reply !== undefined && reply !== null) {
        await base.receive(reply);
      }
    },
    () => {
      disposed = true;
      unlistenFn?.();
      unlistenFn = null;
    },
  );

  const connect = async (): Promise<void> => {
    if (!options.listen || unlistenFn || disposed) return;
    if (!connecting) {
      connecting = Promise.resolve(
        options.listen(eventName, (event) => {
          void base.receive(event && typeof event === 'object' && 'payload' in event ? event.payload : event);
        }),
      ).then((stop) => {
        if (disposed) {
          stop();
        } else {
          unlistenFn = stop;
        }
      });
    }
    await connecting;
  };

  if (options.listen) {
    void connect();
  }

  return {
    ...base,
    command,
    eventName,
    connect,
  };
}

/** Create a transport adapter for Android `WebView` (`@JavascriptInterface` JSON string boundary). */
export function createAndroidWebViewTransport(
  options: AndroidWebViewTransportOptions,
): HostBridgeTransport<'android-webview'> {
  const interfaceName = options.interfaceName ?? 'FastMDBridge';
  const postJson =
    options.postMessage ??
    ((json: string) => {
      if (!options.bridgeObject) {
        throw createCodedBridgeError(
          'E_BRIDGE_UNAVAILABLE',
          `Android WebView bridge "${interfaceName}" is unavailable.`,
        );
      }
      return options.bridgeObject.postMessage(json);
    });

  return createBaseHostTransport('android-webview', (msg) => postJson(JSON.stringify(msg)));
}

/** Create a transport adapter for direct in-browser JS communication (zero network). */
export function createBrowserDirectTransport(
  options: BrowserDirectTransportOptions = {},
): HostBridgeTransport<'browser'> {
  const postMessage =
    options.postMessage ??
    ((msg: BridgeMessage) => {
      if (!options.target) {
        throw createCodedBridgeError('E_BRIDGE_UNAVAILABLE', 'Browser direct transport target is unavailable.');
      }
      options.target.postMessage(msg);
    });

  return createBaseHostTransport('browser', postMessage);
}

/** Create a typed transport adapter for any of the 5 `HOST_KINDS`. */
export function createHostTransport(config: HostTransportConfig): HostBridgeTransport {
  switch (config.hostKind) {
    case 'macos-wkwebview':
      return createMacOSWKWebViewTransport(config);
    case 'ios-wkwebview':
      return createIOSWKWebViewTransport(config);
    case 'tauri-ipc':
      return createTauriIpcTransport(config);
    case 'android-webview':
      return createAndroidWebViewTransport(config);
    case 'browser':
      return createBrowserDirectTransport(config);
  }
}

/**
 * Wrap any `BridgeTransport` into a full `BridgeEndpoint` (`request`, `handle`, `emit`, `on`)
 * enforcing envelope and known-payload validation on both outgoing and incoming messages.
 */
export function createTransportBridgeEndpoint(
  transport: BridgeTransport,
): BridgeEndpoint & { dispose(): void } {
  const handlers = new Map<string, BridgeRequestHandler>();
  const listeners = new Map<string, Set<BridgeEventListener>>();
  const pending = new Map<
    string,
    { type: string; resolve: (value: Record<string, unknown>) => void; reject: (err: unknown) => void }
  >();
  let seq = 0;
  let disposed = false;

  const nextId = (): string => `bm-${++seq}`;

  const unsubscribe = transport.subscribe(async (rawMsg) => {
    if (disposed) return;
    const msg = assertValidBridgeEnvelope(rawMsg);

    if (msg.kind === 'response') {
      const waiter = pending.get(msg.id);
      if (!waiter) return;
      pending.delete(msg.id);
      if (isBridgeErrorEnvelopePayload(msg.payload)) {
        const info = msg.payload[BRIDGE_ERROR_KEY];
        waiter.reject(info.code ? createCodedBridgeError(info.code, info.message) : new Error(info.message));
        return;
      }
      try {
        assertValidBridgePayload('response', msg.type, msg.payload);
        waiter.resolve(cloneWireValue(msg.payload));
      } catch (err) {
        waiter.reject(err);
      }
      return;
    }

    if (msg.kind === 'event') {
      const set = listeners.get(msg.type);
      if (!set || set.size === 0) return;
      for (const listener of [...set]) {
        await listener(cloneWireValue(msg.payload));
      }
      return;
    }

    if (msg.kind === 'request') {
      const handler = handlers.get(msg.type);
      const sendError = async (code: string | undefined, message: string) => {
        await transport.send({
          v: BRIDGE_PROTOCOL_VERSION,
          id: msg.id,
          kind: 'response',
          type: msg.type,
          payload: { [BRIDGE_ERROR_KEY]: code ? { code, message } : { message } },
        });
      };

      if (!handler) {
        await sendError('E_BRIDGE_NO_HANDLER', `No handler registered for bridge request "${msg.type}".`);
        return;
      }

      try {
        const res = await handler(cloneWireValue(msg.payload));
        assertValidBridgePayload('response', msg.type, res);
        await transport.send({
          v: BRIDGE_PROTOCOL_VERSION,
          id: msg.id,
          kind: 'response',
          type: msg.type,
          payload: cloneWireValue(res),
        });
      } catch (err) {
        const errorObj = err as Error & { code?: string };
        const message = typeof errorObj?.message === 'string' && errorObj.message.length > 0
          ? errorObj.message
          : 'Bridge handler failed.';
        await sendError(typeof errorObj?.code === 'string' ? errorObj.code : undefined, message);
      }
    }
  });

  const requestImpl = async (type: string, payload: Record<string, unknown>): Promise<Record<string, unknown>> => {
    if (disposed) {
      throw createCodedBridgeError('E_BRIDGE_DISPOSED', 'Bridge endpoint is disposed.');
    }
    const id = nextId();
    const envelope: BridgeMessage = {
      v: BRIDGE_PROTOCOL_VERSION,
      id,
      kind: 'request',
      type,
      payload: cloneWireValue(payload) as Record<string, unknown>,
    };
    assertValidBridgeEnvelope(envelope);

    return new Promise<Record<string, unknown>>((resolve, reject) => {
      pending.set(id, { type, resolve, reject });
      Promise.resolve(transport.send(envelope)).catch((err) => {
        if (pending.delete(id)) {
          reject(err);
        }
      });
    });
  };

  const emitImpl = async (type: string, payload: Record<string, unknown>): Promise<void> => {
    if (disposed) {
      throw createCodedBridgeError('E_BRIDGE_DISPOSED', 'Bridge endpoint is disposed.');
    }
    const envelope: BridgeMessage = {
      v: BRIDGE_PROTOCOL_VERSION,
      id: nextId(),
      kind: 'event',
      type,
      payload: cloneWireValue(payload) as Record<string, unknown>,
    };
    assertValidBridgeEnvelope(envelope);
    await transport.send(envelope);
  };

  const handleImpl = (type: string, handler: BridgeRequestHandler): (() => void) => {
    handlers.set(type, handler);
    return () => {
      if (handlers.get(type) === handler) {
        handlers.delete(type);
      }
    };
  };

  const onImpl = (type: string, listener: BridgeEventListener): (() => void) => {
    let set = listeners.get(type);
    if (!set) {
      set = new Set();
      listeners.set(type, set);
    }
    set.add(listener);
    return () => {
      set.delete(listener);
      if (set.size === 0) {
        listeners.delete(type);
      }
    };
  };

  const dispose = (): void => {
    if (disposed) return;
    disposed = true;
    unsubscribe();
    for (const waiter of pending.values()) {
      waiter.reject(createCodedBridgeError('E_BRIDGE_DISPOSED', 'Bridge endpoint disposed before response arrived.'));
    }
    pending.clear();
    handlers.clear();
    listeners.clear();
    transport.dispose?.();
  };

  return {
    request: requestImpl as BridgeEndpoint['request'],
    handle: handleImpl as BridgeEndpoint['handle'],
    emit: emitImpl as BridgeEndpoint['emit'],
    on: onImpl as BridgeEndpoint['on'],
    dispose,
  };
}
