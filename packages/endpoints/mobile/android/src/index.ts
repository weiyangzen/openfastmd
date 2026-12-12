import { validateWire, WIRE_KINDS } from '@fastmd/diagram-port';
import { extractDiagramFences } from '@fastmd/diagram-port/linkage';
import { checkCsp, checkShellHtmlCsp, OFFLINE_CSP, renderCspMetaTag } from '@fastmd/diagram-port/shell';
import {
  createAndroidWebViewTransport,
  createCodedBridgeError,
  createTransportBridgeEndpoint,
  HOST_KINDS,
  validateBridgeMessage,
} from '@fastmd/diagram-port/bridge';
import type {
  AndroidWebViewTransportOptions,
  BridgeEndpoint,
  HostBridgeTransport,
} from '@fastmd/diagram-port/bridge';

export const ANDROID_HOST_KIND = 'android-webview' as const;
export const ANDROID_DIAGRAM_INTERFACE = 'FastMDBridge' as const;
export const ANDROID_DIAGRAM_LOCAL_SCHEME = 'fastmd-local' as const;
export const ANDROID_ASSET_RENDERER_PREFIX = 'file:///android_asset/fastmd-renderers/' as const;
export const ANDROID_OFFLINE_CSP = OFFLINE_CSP;

export const ANDROID_DIAGRAM_INTERACTIONS = Object.freeze([
  'pinchZoom',
  'treeFold',
  'dualViewToggle',
] as const);

export const ANDROID_DIAGRAM_DUAL_VIEW_MODES = Object.freeze([
  'graph',
  'matrix',
] as const);

export type AndroidDiagramInteraction = (typeof ANDROID_DIAGRAM_INTERACTIONS)[number];
export type AndroidDiagramDualViewMode = (typeof ANDROID_DIAGRAM_DUAL_VIEW_MODES)[number];

export interface AndroidDiagramSubShellCapabilities {
  readonly readOnly: true;
  readonly pinchZoom: true;
  readonly treeFold: true;
  readonly dualViewToggle: true;
  readonly dragWriteBack: false;
  readonly networkRequestsAllowed: 0;
}

export interface AndroidDiagramSubShellDescriptor {
  readonly hostKind: typeof ANDROID_HOST_KIND;
  readonly interfaceName: string;
  readonly scheme: string;
  readonly assetRoot: string;
  readonly csp: string;
  readonly allowsNetwork: false;
  readonly allowsExternalNavigation: false;
  readonly supportedDualViewModes: readonly AndroidDiagramDualViewMode[];
  readonly interactions: readonly AndroidDiagramInteraction[];
  readonly capabilities: AndroidDiagramSubShellCapabilities;
  readonly wireKinds: readonly string[];
}

export interface AndroidDiagramViewState {
  readonly readOnly: true;
  readonly zoomScale: number;
  readonly collapsedNodeIds: readonly string[];
  readonly dualViewMode: AndroidDiagramDualViewMode;
}

export type AndroidDiagramInteractionAction =
  | { readonly type: 'pinchZoom'; readonly scale: number }
  | { readonly type: 'treeFold'; readonly nodeId: string; readonly collapsed?: boolean }
  | { readonly type: 'dualViewToggle'; readonly mode?: AndroidDiagramDualViewMode };

export interface AndroidDiagramSubShellHtmlOptions {
  readonly title?: string;
  readonly bodyHtml?: string;
  readonly scriptSrc?: string;
  readonly styleSrc?: string;
}

export interface AndroidWebViewDiagramBridgeOptions extends AndroidWebViewTransportOptions {
  readonly readOnly?: boolean;
  readonly scheme?: string;
}

export interface AndroidWebViewDiagramBridge {
  readonly descriptor: AndroidDiagramSubShellDescriptor;
  readonly transport: HostBridgeTransport<'android-webview'>;
  readonly endpoint: BridgeEndpoint & { dispose(): void };
  request: BridgeEndpoint['request'];
  handle: BridgeEndpoint['handle'];
  emit: BridgeEndpoint['emit'];
  on: BridgeEndpoint['on'];
  dispose(): void;
}

const MIN_ZOOM_SCALE = 0.5;
const MAX_ZOOM_SCALE = 4.0;
const READ_ONLY_BLOCKED_REQUESTS = new Set(['saveDocument']);
const READ_ONLY_BLOCKED_EVENTS = new Set(['sourcePatch']);
const REMOTE_REF_RE = /^(?:https?:|wss?:|ftp:|javascript:|data:|blob:|filesystem:|content:|\/\/)/i;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function assertLocalAssetRef(ref: string, label: string): void {
  const trimmed = ref.trim();
  if (REMOTE_REF_RE.test(trimmed)) {
    throw createCodedBridgeError('E_OFFLINE_ASSET_FORBIDDEN', `${label} must be a local offline asset path.`);
  }
  if (trimmed.startsWith('file:') && !trimmed.startsWith(ANDROID_ASSET_RENDERER_PREFIX)) {
    throw createCodedBridgeError('E_OFFLINE_ASSET_FORBIDDEN', `${label} file:// assets must live under ${ANDROID_ASSET_RENDERER_PREFIX}.`);
  }
  if (trimmed.includes('..') || /[\s?#%]|\\/.test(trimmed)) {
    throw createCodedBridgeError('E_OFFLINE_ASSET_FORBIDDEN', `${label} contains unsafe path segments or markers.`);
  }
}

export function createAndroidDiagramSubShellDescriptor(
  options: { interfaceName?: string; scheme?: string } = {},
): AndroidDiagramSubShellDescriptor {
  if (!HOST_KINDS.includes(ANDROID_HOST_KIND)) {
    throw createCodedBridgeError('E_UNSUPPORTED_HOST', `Missing ${ANDROID_HOST_KIND} in HOST_KINDS.`);
  }
  const cspCheck = checkCsp(ANDROID_OFFLINE_CSP);
  if (!cspCheck.ok) {
    throw createCodedBridgeError('E_OFFLINE_CSP_VIOLATION', cspCheck.violations.join('; '));
  }
  return Object.freeze({
    hostKind: ANDROID_HOST_KIND,
    interfaceName: options.interfaceName ?? ANDROID_DIAGRAM_INTERFACE,
    scheme: options.scheme ?? ANDROID_DIAGRAM_LOCAL_SCHEME,
    assetRoot: ANDROID_ASSET_RENDERER_PREFIX,
    csp: ANDROID_OFFLINE_CSP,
    allowsNetwork: false,
    allowsExternalNavigation: false,
    supportedDualViewModes: ANDROID_DIAGRAM_DUAL_VIEW_MODES,
    interactions: ANDROID_DIAGRAM_INTERACTIONS,
    capabilities: Object.freeze({
      readOnly: true,
      pinchZoom: true,
      treeFold: true,
      dualViewToggle: true,
      dragWriteBack: false,
      networkRequestsAllowed: 0,
    }),
    wireKinds: WIRE_KINDS,
  });
}

export function createInitialAndroidDiagramViewState(): AndroidDiagramViewState {
  return Object.freeze({
    readOnly: true,
    zoomScale: 1,
    collapsedNodeIds: Object.freeze([]),
    dualViewMode: 'graph',
  });
}

export function reduceAndroidDiagramViewState(
  state: AndroidDiagramViewState,
  action: AndroidDiagramInteractionAction,
): AndroidDiagramViewState {
  switch (action.type) {
    case 'pinchZoom': {
      const nextScale = Number.isFinite(action.scale)
        ? Math.min(MAX_ZOOM_SCALE, Math.max(MIN_ZOOM_SCALE, action.scale))
        : state.zoomScale;
      return Object.freeze({ ...state, zoomScale: nextScale });
    }
    case 'treeFold': {
      const id = action.nodeId.trim();
      if (!id) return state;
      const collapsed = new Set(state.collapsedNodeIds);
      const shouldCollapse = action.collapsed ?? !collapsed.has(id);
      if (shouldCollapse) collapsed.add(id);
      else collapsed.delete(id);
      return Object.freeze({
        ...state,
        collapsedNodeIds: Object.freeze([...collapsed].sort()),
      });
    }
    case 'dualViewToggle': {
      const nextMode: AndroidDiagramDualViewMode =
        action.mode ?? (state.dualViewMode === 'graph' ? 'matrix' : 'graph');
      return Object.freeze({ ...state, dualViewMode: nextMode });
    }
  }
}

export function renderAndroidDiagramSubShellHtml(options: AndroidDiagramSubShellHtmlOptions = {}): string {
  const title = escapeHtml(options.title ?? 'FastMD Diagram');
  const scriptTag = options.scriptSrc
    ? (() => {
        assertLocalAssetRef(options.scriptSrc, 'scriptSrc');
        return `<script type="module" src="${escapeHtml(options.scriptSrc)}"></script>`;
      })()
    : '';
  const styleTag = options.styleSrc
    ? (() => {
        assertLocalAssetRef(options.styleSrc, 'styleSrc');
        return `<link rel="stylesheet" href="${escapeHtml(options.styleSrc)}">`;
      })()
    : '';
  const body = options.bodyHtml ?? '<main id="diagram-root" data-readonly="true"></main>';
  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=4.0, user-scalable=yes">',
    renderCspMetaTag(ANDROID_OFFLINE_CSP),
    `<title>${title}</title>`,
    styleTag,
    scriptTag,
    '</head>',
    `<body>${body}</body>`,
    '</html>',
  ]
    .filter(Boolean)
    .join('\n');

  const check = checkShellHtmlCsp(html);
  if (!check.ok) {
    throw createCodedBridgeError('E_OFFLINE_CSP_VIOLATION', check.violations.join('; '));
  }
  return html;
}

export function createAndroidWebViewDiagramBridge(
  options: AndroidWebViewDiagramBridgeOptions = {},
): AndroidWebViewDiagramBridge {
  const readOnly = options.readOnly ?? true;
  const descriptor = createAndroidDiagramSubShellDescriptor({
    interfaceName: options.interfaceName,
    scheme: options.scheme,
  });
  const transport = createAndroidWebViewTransport({
    interfaceName: descriptor.interfaceName,
    postMessage: options.postMessage,
    bridgeObject: options.bridgeObject,
  });
  const endpoint = createTransportBridgeEndpoint(transport);

  const requestImpl = (async (type: string, payload: Record<string, unknown>) => {
    if (readOnly && READ_ONLY_BLOCKED_REQUESTS.has(type)) {
      throw createCodedBridgeError('E_READ_ONLY', `Android diagram sub-shell is read-only and blocks "${type}".`);
    }
    return endpoint.request(type, payload);
  }) as BridgeEndpoint['request'];

  const emitImpl = (async (type: string, payload: Record<string, unknown>) => {
    if (readOnly && READ_ONLY_BLOCKED_EVENTS.has(type)) {
      throw createCodedBridgeError('E_READ_ONLY', `Android diagram sub-shell is read-only and blocks "${type}".`);
    }
    return endpoint.emit(type, payload);
  }) as BridgeEndpoint['emit'];

  return {
    descriptor,
    transport,
    endpoint,
    request: requestImpl,
    handle: endpoint.handle,
    emit: emitImpl,
    on: endpoint.on,
    dispose: () => endpoint.dispose(),
  };
}

export {
  checkCsp,
  checkShellHtmlCsp,
  extractDiagramFences,
  OFFLINE_CSP,
  validateBridgeMessage,
  validateWire,
};
