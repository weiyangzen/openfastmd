import { validateWire } from '@fastmd/diagram-port';
import { checkCsp, OFFLINE_CSP } from '@fastmd/diagram-port/shell';
import type {
  AppDataRequest,
  DocumentOpened,
  RecentLedger,
  SaveRequest,
  SaveResult,
} from '@fastmd/diagram-port';
import type {
  AppDataResponse,
  BridgeEndpoint,
  LoadDocumentResponse,
} from '@fastmd/diagram-port/bridge';

export const LINUX_PLATFORM_ID = 'ubuntu' as const;
export const LINUX_DISPLAY_SERVERS = ['wayland', 'x11'] as const;
export const LINUX_TRIGGER_MODES = ['select-space', 'open-with'] as const;
export const NAUTILUS_PREVIEWER_BUS = 'org.gnome.NautilusPreviewer' as const;
export const NAUTILUS_PREVIEWER_PATH = '/org/gnome/NautilusPreviewer' as const;
export const NAUTILUS_PREVIEWER_INTERFACE = 'org.gnome.NautilusPreviewer' as const;
export const LINUX_MARKDOWN_MIME_TYPES = ['text/markdown', 'text/x-markdown'] as const;
export const LINUX_MARKDOWN_EXTENSIONS = ['md', 'markdown'] as const;

export type LinuxDisplayServer = (typeof LINUX_DISPLAY_SERVERS)[number];
export type LinuxTriggerMode = (typeof LINUX_TRIGGER_MODES)[number];

export interface LinuxDesktopStatus {
  displayServer: LinuxDisplayServer;
  triggerMode: LinuxTriggerMode;
  dbusTakeoverActive: boolean;
  otherEditionHoldsTrigger: boolean;
  mimeRegistered: boolean;
  systemPreviewerRestorable: boolean;
}

export interface LinuxEndpointCapabilities {
  readonly platformId: typeof LINUX_PLATFORM_ID;
  readonly displayServer: LinuxDisplayServer;
  readonly triggerMode: LinuxTriggerMode;
  readonly interceptsKeyboard: false;
  readonly dbusTakeoverActive: boolean;
  readonly otherEditionHoldsTrigger: boolean;
  readonly mimeTypes: readonly string[];
  readonly extensions: readonly string[];
  readonly mimeRegistered: boolean;
  readonly systemPreviewerRestorable: boolean;
  readonly offlineCspOk: boolean;
}

export type PreviewForwardReason =
  | 'trigger-disabled'
  | 'open-with-only'
  | 'empty-selection'
  | 'multi-selection'
  | 'remote-uri'
  | 'non-markdown'
  | 'directory-target';

export type LinuxPreviewRouteResult =
  | { outcome: 'preview'; localPath: string }
  | { outcome: 'forward'; uris: string[]; reason: PreviewForwardReason };

export interface LinuxBridgeClient {
  loadDocument(documentId: string): Promise<LoadDocumentResponse>;
  saveDocument(request: SaveRequest): Promise<SaveResult>;
  appData(request: AppDataRequest): Promise<AppDataResponse>;
  recentLedger(): Promise<RecentLedger>;
  onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void;
}

function decodeFileUri(rawUri: string): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed.startsWith('file://') || trimmed.endsWith('/')) {
    return null;
  }
  const rest = trimmed.slice('file://'.length);
  let decoded: string;
  try {
    decoded = decodeURIComponent(rest);
  } catch {
    return null;
  }
  if (decoded.startsWith('localhost/')) {
    return `/${decoded.slice('localhost/'.length)}`;
  }
  if (decoded.startsWith('/')) {
    return decoded;
  }
  return null;
}

function isLocalMarkdownExtension(path: string): boolean {
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) {
    return false;
  }
  return base.slice(dot + 1).toLowerCase() === 'md';
}

export function classifyPreviewUriList(
  uris: readonly string[],
  options: {
    triggerInstalled?: boolean;
    triggerMode?: LinuxTriggerMode;
  } = {},
): LinuxPreviewRouteResult {
  const triggerInstalled = options.triggerInstalled ?? true;
  const triggerMode = options.triggerMode ?? 'select-space';
  const copy = [...uris];

  if (!triggerInstalled) {
    return { outcome: 'forward', uris: copy, reason: 'trigger-disabled' };
  }
  if (triggerMode !== 'select-space') {
    return { outcome: 'forward', uris: copy, reason: 'open-with-only' };
  }
  if (copy.length === 0) {
    return { outcome: 'forward', uris: copy, reason: 'empty-selection' };
  }
  if (copy.length !== 1) {
    return { outcome: 'forward', uris: copy, reason: 'multi-selection' };
  }

  const raw = copy[0].trim();
  if (raw.endsWith('/')) {
    return { outcome: 'forward', uris: copy, reason: 'directory-target' };
  }
  if (!raw.startsWith('file://')) {
    return { outcome: 'forward', uris: copy, reason: 'remote-uri' };
  }

  const localPath = decodeFileUri(raw);
  if (!localPath) {
    return { outcome: 'forward', uris: copy, reason: 'remote-uri' };
  }
  if (!isLocalMarkdownExtension(localPath)) {
    return { outcome: 'forward', uris: copy, reason: 'non-markdown' };
  }
  return { outcome: 'preview', localPath };
}

export function resolveOpenWithLaunch(rawArg: string): string | null {
  const trimmed = rawArg.trim();
  if (!trimmed || trimmed.endsWith('/')) {
    return null;
  }
  const localPath = trimmed.startsWith('file://')
    ? decodeFileUri(trimmed)
    : trimmed.includes('://')
      ? null
      : trimmed;
  if (!localPath || !localPath.startsWith('/')) {
    return null;
  }
  return isLocalMarkdownExtension(localPath) ? localPath : null;
}

export function createLinuxEndpointCapabilities(
  status: Partial<LinuxDesktopStatus> = {},
): LinuxEndpointCapabilities {
  const otherEditionHoldsTrigger = Boolean(status.otherEditionHoldsTrigger);
  const triggerMode = status.triggerMode ?? 'select-space';
  const dbusTakeoverActive =
    !otherEditionHoldsTrigger &&
    triggerMode === 'select-space' &&
    (status.dbusTakeoverActive ?? true);
  const cspCheck = checkCsp(OFFLINE_CSP);

  return Object.freeze({
    platformId: LINUX_PLATFORM_ID,
    displayServer: status.displayServer ?? 'wayland',
    triggerMode,
    interceptsKeyboard: false,
    dbusTakeoverActive,
    otherEditionHoldsTrigger,
    mimeTypes: LINUX_MARKDOWN_MIME_TYPES,
    extensions: LINUX_MARKDOWN_EXTENSIONS,
    mimeRegistered: status.mimeRegistered ?? true,
    systemPreviewerRestorable: status.systemPreviewerRestorable ?? true,
    offlineCspOk: cspCheck.ok,
  });
}

export function createLinuxBridgeClient(endpoint: BridgeEndpoint): LinuxBridgeClient {
  if (
    !endpoint ||
    typeof endpoint !== 'object' ||
    typeof endpoint.request !== 'function' ||
    typeof endpoint.on !== 'function'
  ) {
    throw new TypeError('createLinuxBridgeClient requires a BridgeEndpoint.');
  }

  return {
    loadDocument(documentId: string): Promise<LoadDocumentResponse> {
      return endpoint.request('loadDocument', { documentId });
    },
    saveDocument(request: SaveRequest): Promise<SaveResult> {
      return endpoint.request('saveDocument', request);
    },
    appData(request: AppDataRequest): Promise<AppDataResponse> {
      return endpoint.request('appData', request);
    },
    recentLedger(): Promise<RecentLedger> {
      return endpoint.request('recentLedger', {});
    },
    onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void {
      return endpoint.on('documentOpened', (event) => {
        const check = validateWire('documentOpened', event);
        if (!check.ok) {
          throw new Error(`Invalid documentOpened payload: ${check.errors.join('; ')}`);
        }
        return listener(event);
      });
    },
  };
}
