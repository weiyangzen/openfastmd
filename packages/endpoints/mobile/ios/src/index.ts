import { validateWire, WIRE_KINDS } from '@fastmd/diagram-port';
import { extractDiagramFences } from '@fastmd/diagram-port/linkage';
import { checkCsp, checkShellHtmlCsp, OFFLINE_CSP, renderCspMetaTag } from '@fastmd/diagram-port/shell';
import {
  createCodedBridgeError,
  createIOSWKWebViewTransport,
  createTransportBridgeEndpoint,
  HOST_KINDS,
  validateBridgeMessage,
} from '@fastmd/diagram-port/bridge';
import type {
  BridgeEndpoint,
  HostBridgeTransport,
  WKWebViewTransportOptions,
} from '@fastmd/diagram-port/bridge';

export const IOS_HOST_KIND = 'ios-wkwebview' as const;
export const IOS_DIAGRAM_CHANNEL = 'fastmdBridge' as const;
export const IOS_DIAGRAM_LOCAL_SCHEME = 'fastmd-local' as const;
export const IOS_OFFLINE_CSP = OFFLINE_CSP;

export const IOS_DIAGRAM_INTERACTIONS = Object.freeze([
  'pinchZoom',
  'treeFold',
  'dualViewToggle',
] as const);

export const IOS_DIAGRAM_DUAL_VIEW_MODES = Object.freeze([
  'graph',
  'matrix',
] as const);

export type IOSDiagramInteraction = (typeof IOS_DIAGRAM_INTERACTIONS)[number];
export type IOSDiagramDualViewMode = (typeof IOS_DIAGRAM_DUAL_VIEW_MODES)[number];

export interface IOSDiagramSubShellCapabilities {
  readonly readOnly: true;
  readonly pinchZoom: true;
  readonly treeFold: true;
  readonly dualViewToggle: true;
  readonly dragWriteBack: false;
  readonly networkRequestsAllowed: 0;
}

export interface IOSDiagramSubShellDescriptor {
  readonly hostKind: typeof IOS_HOST_KIND;
  readonly channel: string;
  readonly scheme: string;
  readonly csp: string;
  readonly allowsNetwork: false;
  readonly allowsExternalNavigation: false;
  readonly supportedDualViewModes: readonly IOSDiagramDualViewMode[];
  readonly interactions: readonly IOSDiagramInteraction[];
  readonly capabilities: IOSDiagramSubShellCapabilities;
  readonly wireKinds: readonly string[];
}

export interface IOSDiagramViewState {
  readonly readOnly: true;
  readonly zoomScale: number;
  readonly collapsedNodeIds: readonly string[];
  readonly dualViewMode: IOSDiagramDualViewMode;
}

export type IOSDiagramInteractionAction =
  | { readonly type: 'pinchZoom'; readonly scale: number }
  | { readonly type: 'treeFold'; readonly nodeId: string; readonly collapsed?: boolean }
  | { readonly type: 'dualViewToggle'; readonly mode?: IOSDiagramDualViewMode };

export interface IOSDiagramSubShellHtmlOptions {
  readonly title?: string;
  readonly bodyHtml?: string;
  readonly scriptSrc?: string;
  readonly styleSrc?: string;
}

export interface IOSWKWebViewDiagramBridgeOptions extends WKWebViewTransportOptions {
  readonly readOnly?: boolean;
  readonly scheme?: string;
}

export interface IOSWKWebViewDiagramBridge {
  readonly descriptor: IOSDiagramSubShellDescriptor;
  readonly transport: HostBridgeTransport<'ios-wkwebview'>;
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
const REMOTE_REF_RE = /^(?:https?:|wss?:|ftp:|javascript:|data:|\/\/)/i;

function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function assertLocalAssetRef(ref: string, label: string): void {
  if (REMOTE_REF_RE.test(ref.trim())) {
    throw createCodedBridgeError('E_OFFLINE_ASSET_FORBIDDEN', `${label} must be a local offline asset path.`);
  }
}

export function createIOSDiagramSubShellDescriptor(
  options: { channel?: string; scheme?: string } = {},
): IOSDiagramSubShellDescriptor {
  if (!HOST_KINDS.includes(IOS_HOST_KIND)) {
    throw createCodedBridgeError('E_UNSUPPORTED_HOST', `Missing ${IOS_HOST_KIND} in HOST_KINDS.`);
  }
  const cspCheck = checkCsp(IOS_OFFLINE_CSP);
  if (!cspCheck.ok) {
    throw createCodedBridgeError('E_OFFLINE_CSP_VIOLATION', cspCheck.violations.join('; '));
  }
  return Object.freeze({
    hostKind: IOS_HOST_KIND,
    channel: options.channel ?? IOS_DIAGRAM_CHANNEL,
    scheme: options.scheme ?? IOS_DIAGRAM_LOCAL_SCHEME,
    csp: IOS_OFFLINE_CSP,
    allowsNetwork: false,
    allowsExternalNavigation: false,
    supportedDualViewModes: IOS_DIAGRAM_DUAL_VIEW_MODES,
    interactions: IOS_DIAGRAM_INTERACTIONS,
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

export function createInitialIOSDiagramViewState(): IOSDiagramViewState {
  return Object.freeze({
    readOnly: true,
    zoomScale: 1,
    collapsedNodeIds: Object.freeze([]),
    dualViewMode: 'graph',
  });
}

export function reduceIOSDiagramViewState(
  state: IOSDiagramViewState,
  action: IOSDiagramInteractionAction,
): IOSDiagramViewState {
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
      const nextMode: IOSDiagramDualViewMode =
        action.mode ?? (state.dualViewMode === 'graph' ? 'matrix' : 'graph');
      return Object.freeze({ ...state, dualViewMode: nextMode });
    }
  }
}

export function renderIOSDiagramSubShellHtml(options: IOSDiagramSubShellHtmlOptions = {}): string {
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
    renderCspMetaTag(IOS_OFFLINE_CSP),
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

export function createIOSWKWebViewDiagramBridge(
  options: IOSWKWebViewDiagramBridgeOptions = {},
): IOSWKWebViewDiagramBridge {
  const readOnly = options.readOnly ?? true;
  const descriptor = createIOSDiagramSubShellDescriptor({
    channel: options.channel,
    scheme: options.scheme,
  });
  const transport = createIOSWKWebViewTransport({
    channel: descriptor.channel,
    postMessage: options.postMessage,
    webkit: options.webkit,
  });
  const endpoint = createTransportBridgeEndpoint(transport);

  const requestImpl = (async (type: string, payload: Record<string, unknown>) => {
    if (readOnly && READ_ONLY_BLOCKED_REQUESTS.has(type)) {
      throw createCodedBridgeError('E_READ_ONLY', `iOS diagram sub-shell is read-only and blocks "${type}".`);
    }
    return endpoint.request(type, payload);
  }) as BridgeEndpoint['request'];

  const emitImpl = (async (type: string, payload: Record<string, unknown>) => {
    if (readOnly && READ_ONLY_BLOCKED_EVENTS.has(type)) {
      throw createCodedBridgeError('E_READ_ONLY', `iOS diagram sub-shell is read-only and blocks "${type}".`);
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
