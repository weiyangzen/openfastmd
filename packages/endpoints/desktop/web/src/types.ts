import type {
  DocumentOpened,
  Fingerprint,
  OpenVia,
  RecentLedger,
} from '@fastmd/diagram-port';
import type { BridgeEndpoint } from '@fastmd/diagram-port/bridge';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface BrowserFileLike {
  readonly name: string;
  readonly size: number;
  readonly lastModified?: number;
  text(): Promise<string>;
  arrayBuffer?():Promise<ArrayBuffer>;
}

export interface FileSystemWritableLike {
  write(data: string | Uint8Array): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

export type HandlePermissionMode = 'read' | 'readwrite';
export type HandlePermissionState = 'granted' | 'denied' | 'prompt';

export interface FileSystemFileHandleLike {
  readonly kind?: 'file';
  readonly name: string;
  getFile(): Promise<BrowserFileLike>;
  createWritable?(): Promise<FileSystemWritableLike>;
  queryPermission?(descriptor?: { mode?: HandlePermissionMode }): Promise<HandlePermissionState>;
  requestPermission?(descriptor?: { mode?: HandlePermissionMode }): Promise<HandlePermissionState>;
}

export interface PersistentHandleStore {
  loadEntries?(): Promise<RecentLedger['entries']> | RecentLedger['entries'];
  saveEntries?(entries: RecentLedger['entries']): Promise<void> | void;
}

export interface DownloadCopyInput {
  documentId?: string;
  filename?: string;
  text?: string;
}

export interface DownloadCopyResult {
  filename: string;
  text: string;
  byteSize: number;
  triggered: boolean;
}

export interface SaveCapabilityInfo {
  documentId: string;
  writable: boolean;
  canRequestWrite: boolean;
  permission: HandlePermissionState | 'none';
}

export interface OpenedDocumentResult {
  documentId: string;
  opened: DocumentOpened;
  text: string;
  fingerprint: Fingerprint;
  writable: boolean;
  canPromptWrite: boolean;
}

export interface BrowserDocumentInfo {
  documentId: string;
  displayName: string;
  redactedPath: string;
  writable: boolean;
  canPromptWrite: boolean;
  fingerprint: Fingerprint;
}

export interface BrowserHostOptions {
  storage?: StorageLike | null;
  file?: FileSystemFileHandleLike | BrowserFileLike | null;
  storagePrefix?: string;
  now?: () => number;
  requestPermissionOnSave?: boolean;
  persistentHandles?: PersistentHandleStore | null;
  onDownload?: (payload: { filename: string; text: string; byteSize: number }) => void;
}

export interface BrowserHost {
  readonly shell: BridgeEndpoint;
  release?(keep:ReadonlySet<string>):void;
  openFileHandle(
    handle: FileSystemFileHandleLike,
    options?: { via?: OpenVia; documentId?: string;defer?:(commit:()=>Promise<void>)=>void },
  ): Promise<OpenedDocumentResult>;
  openFile(
    file: BrowserFileLike,
    options?: { via?: OpenVia; documentId?: string;defer?:(commit:()=>Promise<void>)=>void },
  ): Promise<OpenedDocumentResult>;
  requestWritePermission(documentId: string): Promise<boolean>;
  canSave(documentId: string): Promise<SaveCapabilityInfo>;
  downloadCopy(input?: DownloadCopyInput): DownloadCopyResult;
  recentSessionLedger(): Promise<RecentLedger>;
  getDocumentInfo(documentId: string): Promise<BrowserDocumentInfo | null>;
  listDocuments(): string[];
  dispose(): void;
}
