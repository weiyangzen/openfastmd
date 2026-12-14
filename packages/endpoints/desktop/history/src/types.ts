import type { AppDataRequest, DocumentOpened, RecentLedgerEntry } from '@fastmd/diagram-port';
import type { AppDataResponse, BridgeEndpoint, LoadDocumentResponse } from '@fastmd/diagram-port/bridge';

export interface SearchDocumentInput {
  id: string;
  title?: string;
  body?: string;
}

export interface SearchHit {
  id: string;
  score: number;
}

export interface SerializedSearchDoc {
  id: string;
  dl: number;
  tf: Record<string, number>;
}

export interface SerializedSearchIndex {
  version: 1;
  avgdl: number;
  docs: SerializedSearchDoc[];
}

export interface SearchIndex {
  readonly size: number;
  query(text: string, k?: number): SearchHit[];
  termCount(): number;
  serialize(): SerializedSearchIndex;
}

export interface HostClientLike {
  readonly endpoint: BridgeEndpoint;
  loadDocument?(documentId: string): Promise<LoadDocumentResponse>;
  appData?(request: AppDataRequest): Promise<AppDataResponse>;
  onDocumentOpened?(listener: (event: DocumentOpened) => void | Promise<void>): () => void;
}

export type HistoryClientLike = BridgeEndpoint | HostClientLike;

export interface HistoryEntry extends RecentLedgerEntry {
  via?: DocumentOpened['via'];
}

export interface HistoryPanelState {
  collapsed: boolean;
}

export interface SemanticRecallState {
  readonly enabled: false;
  readonly reason: 'disabled-by-default-offline';
}

export interface HistoryDiagnosticEntry {
  entryId: string;
  displayName: string;
  redactedPath: string;
  lastOpenedAt: string;
  missing: boolean;
}

export interface HistoryDiagnostics {
  entryCount: number;
  indexedTermCount: number;
  storageKeys: string[];
  collapsed: boolean;
  semanticRecallEnabled: false;
  entries: HistoryDiagnosticEntry[];
}

export interface CreateHistoryOptions {
  client?: HistoryClientLike | null;
  exists?: (documentId: string) => boolean | Promise<boolean>;
  maxEntries?: number;
  sessionOnly?:boolean;
}

export interface HistoryController {
  readonly panel: HistoryPanelState;
  readonly semanticRecall: SemanticRecallState;
  attach(endpoint: HistoryClientLike): Promise<void>;
  entries(): Promise<HistoryEntry[]>;
  clear(): Promise<void>;
  search(text: string, k?: number): Promise<SearchHit[]>;
  diagnostics(): Promise<HistoryDiagnostics>;
  setCollapsed(collapsed: boolean): void;
  toggleCollapsed(): boolean;
  getDocumentId(entryId: string): string | null;
  removeEntry(entryId: string): Promise<void>;
  onChange(listener: () => void): () => void;
  dispose(): void;
}
