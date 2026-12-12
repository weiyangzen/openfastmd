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

export const HOST_CAPABILITIES = Object.freeze([
  'loadDocument',
  'saveDocument',
  'appData',
  'recentLedger',
] as const);

export type HostCapability = (typeof HOST_CAPABILITIES)[number];

export interface HostClient {
  readonly capabilities: readonly HostCapability[];
  readonly endpoint: BridgeEndpoint;
  loadDocument(documentId: string): Promise<LoadDocumentResponse>;
  saveDocument(request: SaveRequest): Promise<SaveResult>;
  appData(request: AppDataRequest): Promise<AppDataResponse>;
  recentLedger(): Promise<RecentLedger>;
  onDocumentOpened(listener: (event: DocumentOpened) => void | Promise<void>): () => void;
}

/**
 * Create a typed host capability client over an `FM-P-07` `BridgeEndpoint`.
 */
export function createHostClient(endpoint: BridgeEndpoint): HostClient {
  if (
    !endpoint ||
    typeof endpoint !== 'object' ||
    typeof endpoint.request !== 'function' ||
    typeof endpoint.on !== 'function'
  ) {
    throw new TypeError('createHostClient requires a BridgeEndpoint with request() and on().');
  }

  return {
    capabilities: HOST_CAPABILITIES,
    endpoint,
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
      return endpoint.on('documentOpened', listener);
    },
  };
}
