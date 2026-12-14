import type {
  DocumentOpened,
  Fingerprint,
  OpenVia,
  RecentLedger,
  RecentLedgerEntry,
  SaveResult,
} from '@fastmd/diagram-port';
import {
  createBrowserDirectTransport,
  createCodedBridgeError,
  createTransportBridgeEndpoint,
} from '@fastmd/diagram-port/bridge';
import type { BridgeEndpoint, HostBridgeTransport } from '@fastmd/diagram-port/bridge';
import { applyDocumentEdit, compareFingerprint, validateDocumentByteSize } from '@fastmd/diagram-port/linkage';
import { createBrowserAppDataStore } from './storage.ts';
import type {
  BrowserDocumentInfo,
  BrowserFileLike,
  BrowserHost,
  BrowserHostOptions,
  DownloadCopyInput,
  DownloadCopyResult,
  FileSystemFileHandleLike,
  HandlePermissionState,
  OpenedDocumentResult,
  SaveCapabilityInfo,
} from './types.ts';

export type {
  BrowserDocumentInfo,
  BrowserFileLike,
  BrowserHost,
  BrowserHostOptions,
  DownloadCopyInput,
  DownloadCopyResult,
  FileSystemFileHandleLike,
  FileSystemWritableLike,
  HandlePermissionMode,
  HandlePermissionState,
  OpenedDocumentResult,
  PersistentHandleStore,
  SaveCapabilityInfo,
  StorageLike,
} from './types.ts';

const utf8Encoder = new TextEncoder();

interface DocumentRecord {
  documentId: string;
  displayName: string;
  redactedPath: string;
  handle: FileSystemFileHandleLike | null;
  file: BrowserFileLike | null;
  text: string | null;
  fingerprint: Fingerprint | null;
}

interface SessionRecentRecord {
  entryId: string;
  displayName: string;
  redactedPath: string;
  lastOpenedAt: string;
  hasPersistentHandle: boolean;
}

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

async function readMarkdown(file: BrowserFileLike) {
  const max = 8 * 1024 * 1024;
  if (file.size > max) throw Error('File exceeds 8 MiB.');
  const text = file.arrayBuffer
    ? new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    : await file.text();
  if (utf8ByteLength(text) > max || text.includes('\0'))
    throw Error('Expected a UTF-8 Markdown file up to 8 MiB.');
  return text;
}

function normalizeLineEndings(text: string): string {
  return String(text).replaceAll('\r\n', '\n').replaceAll('\r', '\n');
}

function isFileHandle(value: unknown): value is FileSystemFileHandleLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as FileSystemFileHandleLike).getFile === 'function'
  );
}

function isBrowserFile(value: unknown): value is BrowserFileLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as BrowserFileLike).text === 'function' &&
    typeof (value as BrowserFileLike).name === 'string'
  );
}

function sanitizeDisplayName(rawName: string): string {
  const clean =
    String(rawName ?? '')
      .split(/[\\/]/)
      .filter(Boolean)
      .pop() ?? '';
  const stripped = clean.replace(/^(?:[/\\]+|[A-Za-z]:)+/, '').trim();
  return stripped.length > 0 ? stripped : 'untitled.md';
}

function isSupportedMarkdownName(filename: string): boolean {
  const lower = filename.toLowerCase();
  return lower.endsWith('.md') || lower.endsWith('.markdown');
}

function ensureDownloadFilename(rawName: string): string {
  const clean = sanitizeDisplayName(rawName);
  return isSupportedMarkdownName(clean) ? clean : `${clean}.md`;
}

function extractFingerprint(file: BrowserFileLike, fallbackText?: string): Fingerprint {
  const mtimeMs =
    typeof file.lastModified === 'number' && Number.isFinite(file.lastModified) && file.lastModified >= 0
      ? file.lastModified
      : 0;
  const byteSize =
    typeof file.size === 'number' && Number.isInteger(file.size) && file.size >= 0
      ? file.size
      : utf8ByteLength(fallbackText ?? '');
  return { mtimeMs, byteSize };
}

function isPermissionError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const name = (error as { name?: unknown }).name;
  return name === 'NotAllowedError' || name === 'SecurityError';
}

function triggerBrowserBlobDownload(filename: string, text: string): boolean {
  if (
    typeof document === 'undefined' ||
    typeof Blob === 'undefined' ||
    typeof URL === 'undefined' ||
    typeof URL.createObjectURL !== 'function'
  ) {
    return false;
  }

  const blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body?.appendChild(anchor);
  anchor.click();
  anchor.remove();
  if (typeof URL.revokeObjectURL === 'function') {
    setTimeout(() => {
      URL.revokeObjectURL(blobUrl);
    }, 1000);
  }
  return true;
}

/**
 * Create the login-free, offline browser host over the `FM-P-07` browser-direct bridge transport.
 */
export function createBrowserHost(options: BrowserHostOptions = {}): BrowserHost {
  let shellTransport!: HostBridgeTransport<'browser'>;
  let hostTransport!: HostBridgeTransport<'browser'>;

  shellTransport = createBrowserDirectTransport({
    postMessage: (msg) => hostTransport.receive(msg),
  });
  hostTransport = createBrowserDirectTransport({
    postMessage: (msg) => shellTransport.receive(msg),
  });

  const shell: BridgeEndpoint & { dispose(): void } = createTransportBridgeEndpoint(shellTransport);
  const host: BridgeEndpoint & { dispose(): void } = createTransportBridgeEndpoint(hostTransport);
  const appDataStore = createBrowserAppDataStore(options.storage, options.storagePrefix);

  const docs = new Map<string, DocumentRecord>();
  const recentRecords: SessionRecentRecord[] = [];
  let activeDocumentId: string | null = null;
  let docSeq = 0;

  const nowMs = (): number => {
    const val = options.now ? options.now() : Date.now();
    return Number.isFinite(val) && val >= 0 ? Math.floor(val) : 0;
  };

  const queryWritePermission = async (
    handle: FileSystemFileHandleLike | null,
  ): Promise<{ state: HandlePermissionState | 'none'; canRequestWrite: boolean }> => {
    if (!handle || typeof handle.createWritable !== 'function') {
      return { state: 'none', canRequestWrite: false };
    }
    if (typeof handle.queryPermission !== 'function') {
      return { state: 'granted', canRequestWrite: false };
    }
    try {
      const state = await handle.queryPermission({ mode: 'readwrite' });
      return {
        state,
        canRequestWrite: state !== 'granted' && typeof handle.requestPermission === 'function',
      };
    } catch {
      return { state: 'denied', canRequestWrite: false };
    }
  };

  const hasPersistentReadPermission = async (handle: FileSystemFileHandleLike | null): Promise<boolean> => {
    if (!handle || !options.persistentHandles || typeof handle.queryPermission !== 'function') {
      return false;
    }
    try {
      return (await handle.queryPermission({ mode: 'read' })) === 'granted';
    } catch {
      return false;
    }
  };

  const allocateDocumentId = (displayName: string, explicitId?: string): string => {
    if (explicitId && explicitId.trim().length > 0) {
      return sanitizeDisplayName(explicitId);
    }
    if (!docs.has(displayName)) {
      return displayName;
    }
    docSeq += 1;
    return `doc-${docSeq}/${displayName}`;
  };

  const upsertRecentRecord = async (record: DocumentRecord, openedAt: string): Promise<void> => {
    const idx = recentRecords.findIndex((entry) => entry.entryId === record.documentId);
    if (idx >= 0) {
      recentRecords.splice(idx, 1);
    }
    const persistent = await hasPersistentReadPermission(record.handle);
    recentRecords.unshift({
      entryId: record.documentId,
      displayName: record.displayName,
      redactedPath: record.redactedPath,
      lastOpenedAt: openedAt,
      hasPersistentHandle: persistent,
    });
    if (recentRecords.length > 50) {
      recentRecords.length = 50;
    }

    if (persistent && options.persistentHandles?.saveEntries) {
      const persistable = recentRecords
        .filter((entry) => entry.hasPersistentHandle)
        .map((entry) => ({
          entryId: entry.entryId,
          displayName: entry.displayName,
          redactedPath: entry.redactedPath,
          lastOpenedAt: entry.lastOpenedAt,
          missing: false,
        }));
      await options.persistentHandles.saveEntries(persistable);
    }
  };

  const readRecordFile = async (
    record: DocumentRecord,
  ): Promise<{ text: string; fingerprint: Fingerprint }> => {
    if (record.handle) {
      const file = await record.handle.getFile();
      const rawText = await readMarkdown(file);
      const text = normalizeLineEndings(rawText);
      const fingerprint = extractFingerprint(file, rawText);
      record.file = file;
      record.text = text;
      record.fingerprint = fingerprint;
      return { text, fingerprint: { ...fingerprint } };
    }
    if (record.file) {
      const rawText = await readMarkdown(record.file);
      const text = normalizeLineEndings(rawText);
      const fingerprint = extractFingerprint(record.file, rawText);
      record.text = text;
      record.fingerprint = fingerprint;
      return { text, fingerprint: { ...fingerprint } };
    }
    throw createCodedBridgeError(
      'E_DOCUMENT_NOT_FOUND',
      `Document "${record.documentId}" has no readable source.`,
    );
  };

  if (options.file) {
    if (isFileHandle(options.file)) {
      const displayName = sanitizeDisplayName(options.file.name);
      const docId = allocateDocumentId(displayName);
      docs.set(docId, {
        documentId: docId,
        displayName,
        redactedPath: displayName,
        handle: options.file,
        file: null,
        text: null,
        fingerprint: null,
      });
      activeDocumentId = docId;
    } else if (isBrowserFile(options.file)) {
      const displayName = sanitizeDisplayName(options.file.name);
      const docId = allocateDocumentId(displayName);
      docs.set(docId, {
        documentId: docId,
        displayName,
        redactedPath: displayName,
        handle: null,
        file: options.file,
        text: null,
        fingerprint: null,
      });
      activeDocumentId = docId;
    }
  }

  host.handle('loadDocument', async ({ documentId }) => {
    const record = docs.get(documentId);
    if (!record) {
      throw createCodedBridgeError('E_DOCUMENT_NOT_FOUND', `Document "${documentId}" does not exist.`);
    }
    try {
      const loaded = await readRecordFile(record);
      return {
        documentId: record.documentId,
        text: loaded.text,
        fingerprint: loaded.fingerprint,
      };
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error) {
        throw error;
      }
      throw createCodedBridgeError(
        'E_DOCUMENT_UNREADABLE',
        error instanceof Error ? error.message : `Unable to read "${documentId}".`,
      );
    }
  });

  host.handle('saveDocument', async ({ documentId, expectedFingerprint, edit }): Promise<SaveResult> => {
    const record = docs.get(documentId);
    if (!record) {
      return {
        documentId,
        status: 'rejected',
        message: 'No writable Markdown file handle is attached; download a copy instead.',
      };
    }

    if (!record.handle || typeof record.handle.createWritable !== 'function') {
      return {
        documentId,
        status: 'rejected',
        message: 'The opened Markdown file is read-only; download a copy to keep your edits.',
      };
    }

    let permState: HandlePermissionState = 'granted';
    if (typeof record.handle.queryPermission === 'function') {
      try {
        permState = await record.handle.queryPermission({ mode: 'readwrite' });
      } catch {
        permState = 'denied';
      }
      if (
        permState === 'prompt' &&
        options.requestPermissionOnSave !== false &&
        typeof record.handle.requestPermission === 'function'
      ) {
        try {
          permState = await record.handle.requestPermission({ mode: 'readwrite' });
        } catch {
          permState = 'denied';
        }
      }
    }

    if (permState !== 'granted') {
      return {
        documentId,
        status: 'rejected',
        message: 'Write permission was not granted by the browser; download a copy instead.',
      };
    }

    let currentFile: BrowserFileLike;
    let currentRawText: string;
    try {
      currentFile = await record.handle.getFile();
      currentRawText = await readMarkdown(currentFile);
    } catch (error) {
      return {
        documentId,
        status: 'rejected',
        message: error instanceof Error ? error.message : 'Unable to read the file before saving.',
      };
    }

    const currentFingerprint = extractFingerprint(currentFile, currentRawText);
    const currentText = normalizeLineEndings(currentRawText);
    if (
      compareFingerprint(expectedFingerprint, currentFingerprint) === 'conflict' ||
      (record.text !== null && record.text !== currentText)
    ) {
      return {
        documentId,
        status: 'conflict',
        message: 'The file changed on disk after it was opened; reload or download a copy.',
      };
    }

    let nextText: string;
    try {
      nextText = applyDocumentEdit(currentText, edit);
    } catch (error) {
      return {
        documentId,
        status: 'rejected',
        message: error instanceof Error ? error.message : 'Invalid document edit.',
      };
    }

    const nextByteSize = utf8ByteLength(nextText);
    const sizeCheck = validateDocumentByteSize(nextByteSize);
    if (!sizeCheck.ok) {
      return {
        documentId,
        status: 'rejected',
        message: sizeCheck.message,
      };
    }

    let writable;
    try {
      writable = await record.handle.createWritable();
    } catch (error) {
      return {
        documentId,
        status: 'rejected',
        message: isPermissionError(error)
          ? 'Browser denied write access; download a copy instead.'
          : error instanceof Error
            ? error.message
            : 'Unable to open writable stream.',
      };
    }

    try {
      await writable.write(nextText);
      await writable.close();
    } catch (error) {
      try {
        await writable.abort?.(error);
      } catch {
        // Ignore abort cleanup failures.
      }
      return {
        documentId,
        status: 'rejected',
        message: error instanceof Error ? error.message : 'Failed to write file changes.',
      };
    }

    let nextFingerprint: Fingerprint = {
      mtimeMs: Math.max(nowMs(), currentFingerprint.mtimeMs + 1),
      byteSize: nextByteSize,
    };
    try {
      const updatedFile = await record.handle.getFile();
      const updatedRaw = await updatedFile.text();
      if (normalizeLineEndings(updatedRaw) === nextText) {
        nextFingerprint = extractFingerprint(updatedFile, updatedRaw);
        record.file = updatedFile;
      }
    } catch {
      // Keep derived post-write fingerprint if handle refresh is unavailable.
    }

    record.text = nextText;
    record.fingerprint = nextFingerprint;

    return {
      documentId,
      status: 'saved',
      fingerprint: { ...nextFingerprint },
    };
  });

  host.handle('appData', (req) => appDataStore.handle(req));

  const buildRecentLedger = async (): Promise<RecentLedger> => {
    const entries: RecentLedgerEntry[] = [];
    for (const rec of recentRecords) {
      const doc = docs.get(rec.entryId);
      let missing = !doc;
      if (doc?.handle) {
        try {
          await doc.handle.getFile();
          missing = false;
        } catch {
          missing = true;
        }
      }
      entries.push({
        entryId: rec.entryId,
        displayName: rec.displayName,
        redactedPath: rec.redactedPath,
        lastOpenedAt: rec.lastOpenedAt,
        missing,
      });
    }
    return { entries };
  };

  host.handle('recentLedger', () => buildRecentLedger());

  const openPreparedRecord = async (
    record: DocumentRecord,
    via: OpenVia,
    defer?: (commit: () => Promise<void>) => void,
  ): Promise<OpenedDocumentResult> => {
    const loaded = await readRecordFile(record);
    const perm = await queryWritePermission(record.handle);
    const openedAt = new Date(nowMs()).toISOString();
    const opened: DocumentOpened = {
      documentId: record.documentId,
      displayName: record.displayName,
      redactedPath: record.redactedPath,
      openedAt,
      via,
    };
    const result = {
      documentId: record.documentId,
      opened,
      text: loaded.text,
      fingerprint: loaded.fingerprint,
      writable: perm.state === 'granted',
      canPromptWrite: perm.canRequestWrite,
    };
    let committed = false;
    const commit = async () => {
      if (committed) return;
      committed = true;
      docs.set(record.documentId, record);
      activeDocumentId = record.documentId;
      await upsertRecentRecord(record, openedAt).catch(() => {});
      await host.emit('documentOpened', opened).catch(() => {});
    };
    if (defer) defer(commit);
    else await commit();
    return result;
  };

  return {
    shell,
    release(keep) {
      for (const [id, record] of docs) {
        if (id !== activeDocumentId) record.text = null;
        if (!keep.has(id) && !recentRecords.some((r) => r.entryId === id)) docs.delete(id);
      }
    },
    async openFileHandle(
      handle: FileSystemFileHandleLike,
      openOptions: { via?: OpenVia; documentId?: string; defer?: (commit: () => Promise<void>) => void } = {},
    ): Promise<OpenedDocumentResult> {
      const existing = [...docs.values()].find((item) => item.handle === handle);
      const displayName = sanitizeDisplayName(handle.name);
      const record: DocumentRecord = existing
        ? { ...existing }
        : {
            documentId: allocateDocumentId(displayName, openOptions.documentId),
            displayName,
            redactedPath: displayName,
            handle,
            file: null,
            text: null,
            fingerprint: null,
          };
      return openPreparedRecord(record, openOptions.via ?? 'picker', openOptions.defer);
    },
    async openFile(
      file: BrowserFileLike,
      openOptions: { via?: OpenVia; documentId?: string; defer?: (commit: () => Promise<void>) => void } = {},
    ): Promise<OpenedDocumentResult> {
      const displayName = sanitizeDisplayName(file.name);
      const record: DocumentRecord = {
        documentId: allocateDocumentId(displayName, openOptions.documentId),
        displayName,
        redactedPath: displayName,
        handle: null,
        file,
        text: null,
        fingerprint: null,
      };
      return openPreparedRecord(record, openOptions.via ?? 'picker', openOptions.defer);
    },
    async requestWritePermission(documentId: string): Promise<boolean> {
      const record = docs.get(documentId);
      if (!record?.handle || typeof record.handle.createWritable !== 'function') {
        return false;
      }
      if (typeof record.handle.requestPermission !== 'function') {
        return true;
      }
      try {
        const result = await record.handle.requestPermission({ mode: 'readwrite' });
        return result === 'granted';
      } catch {
        return false;
      }
    },
    async canSave(documentId: string): Promise<SaveCapabilityInfo> {
      const record = docs.get(documentId);
      if (!record) {
        return {
          documentId,
          writable: false,
          canRequestWrite: false,
          permission: 'none',
        };
      }
      const perm = await queryWritePermission(record.handle);
      return {
        documentId,
        writable: perm.state === 'granted',
        canRequestWrite: perm.canRequestWrite,
        permission: perm.state,
      };
    },
    downloadCopy(input: DownloadCopyInput = {}): DownloadCopyResult {
      const targetId = input.documentId ?? activeDocumentId ?? undefined;
      const record = targetId ? docs.get(targetId) : undefined;
      const text = input.text ?? record?.text ?? '';
      const filename = ensureDownloadFilename(input.filename ?? record?.displayName ?? 'document.md');
      const byteSize = utf8ByteLength(text);

      let triggered = false;
      if (options.onDownload) {
        options.onDownload({ filename, text, byteSize });
        triggered = true;
      } else {
        triggered = triggerBrowserBlobDownload(filename, text);
      }

      return {
        filename,
        text,
        byteSize,
        triggered,
      };
    },
    recentSessionLedger(): Promise<RecentLedger> {
      return buildRecentLedger();
    },
    async getDocumentInfo(documentId: string): Promise<BrowserDocumentInfo | null> {
      const record = docs.get(documentId);
      if (!record) return null;
      const loaded =
        record.text !== null && record.fingerprint !== null
          ? { fingerprint: record.fingerprint }
          : await readRecordFile(record);
      const perm = await queryWritePermission(record.handle);
      return {
        documentId: record.documentId,
        displayName: record.displayName,
        redactedPath: record.redactedPath,
        writable: perm.state === 'granted',
        canPromptWrite: perm.canRequestWrite,
        fingerprint: { ...loaded.fingerprint },
      };
    },
    listDocuments(): string[] {
      return [...docs.keys()];
    },
    dispose(): void {
      shell.dispose();
      host.dispose();
    },
  };
}
