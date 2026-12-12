import { applyDocumentEdit, compareFingerprint, validateDocumentByteSize } from '../linkage/index.ts';
import type { DocumentOpened, Fingerprint, OpenVia } from '../port/types.ts';
import {
  createCodedBridgeError,
  createHostTransport,
  createTransportBridgeEndpoint,
} from './protocol.ts';
import type { BridgeEndpoint, HostBridgeTransport, HostKind } from './protocol.ts';

const utf8Encoder = new TextEncoder();

function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

export interface MemoryBridgeOptions {
  hostKind?: HostKind;
}

export interface MemoryBridge {
  shell: BridgeEndpoint;
  host: BridgeEndpoint;
  dispose(): void;
}

export interface MemoryHostOptions {
  documents?: Record<string, string>;
  now?: () => number;
  readOnly?: boolean;
  hostKind?: HostKind;
}

export interface MemoryHostStats {
  fileReads: number;
  fileWrites: number;
}

export interface MemoryHost {
  shell: BridgeEndpoint;
  openDocument(id: string, via?: OpenVia): Promise<DocumentOpened>;
  selectionChanged(ids: readonly string[]): void;
  writeExternal(id: string, text: string): Fingerprint;
  deleteExternal(id: string): boolean;
  readDisk(id: string): string | undefined;
  listFiles(): string[];
  readonly stats: MemoryHostStats;
  dispose(): void;
}

/**
 * Create a paired in-memory `shell <-> host` bridge using the shared wire protocol
 * (`E_BRIDGE_INVALID` on malformed envelopes or known payloads).
 */
export function createMemoryBridge(options: MemoryBridgeOptions = {}): MemoryBridge {
  const hostKind = options.hostKind ?? 'browser';
  let shellTransport!: HostBridgeTransport;
  let hostTransport!: HostBridgeTransport;

  const makeTransport = (peer: () => HostBridgeTransport): HostBridgeTransport => {
    switch (hostKind) {
      case 'macos-wkwebview':
      case 'ios-wkwebview':
        return createHostTransport({
          hostKind,
          postMessage: (msg) => peer().receive(msg),
        });
      case 'tauri-ipc':
        return createHostTransport({
          hostKind: 'tauri-ipc',
          invoke: async (_cmd, args) => {
            await peer().receive(args?.message);
            return undefined;
          },
        });
      case 'android-webview':
        return createHostTransport({
          hostKind: 'android-webview',
          postMessage: (json) => peer().receive(json),
        });
      case 'browser':
        return createHostTransport({
          hostKind: 'browser',
          postMessage: (msg) => peer().receive(msg),
        });
    }
  };

  shellTransport = makeTransport(() => hostTransport);
  hostTransport = makeTransport(() => shellTransport);

  const shell = createTransportBridgeEndpoint(shellTransport);
  const host = createTransportBridgeEndpoint(hostTransport);

  return {
    shell,
    host,
    dispose(): void {
      shell.dispose();
      host.dispose();
    },
  };
}

interface StoredDocument {
  text: string;
  fingerprint: Fingerprint;
}

interface RecentRecord {
  entryId: string;
  displayName: string;
  redactedPath: string;
  lastOpenedAt: string;
}

/**
 * Create an in-memory host simulation backed by `createMemoryBridge()` for leaf gates
 * and acceptance journeys (`loadDocument`, `saveDocument`, `appData`, `recentLedger`, `documentOpened`).
 */
export function createMemoryHost(options: MemoryHostOptions = {}): MemoryHost {
  const bridge = createMemoryBridge({ hostKind: options.hostKind });
  const { shell, host } = bridge;

  const currentWallMs = (): number => Math.max(0, Math.floor(options.now ? options.now() : Date.now()));
  let logicalMs = currentWallMs();
  const nextMtime = (): number => {
    logicalMs = Math.max(logicalMs + 1, currentWallMs());
    return logicalMs;
  };

  const docs = new Map<string, StoredDocument>();
  for (const [id, text] of Object.entries(options.documents ?? {})) {
    docs.set(id, {
      text,
      fingerprint: { mtimeMs: logicalMs, byteSize: utf8ByteLength(text) },
    });
  }

  const appDataStore = new Map<string, string>();
  const recentEntries: RecentRecord[] = [];
  const stats: MemoryHostStats = { fileReads: 0, fileWrites: 0 };

  host.handle('loadDocument', ({ documentId }) => {
    const doc = docs.get(documentId);
    if (!doc) {
      throw createCodedBridgeError('E_DOCUMENT_NOT_FOUND', `Document "${documentId}" does not exist.`);
    }
    stats.fileReads += 1;
    return {
      text: doc.text,
      fingerprint: { ...doc.fingerprint },
    };
  });

  host.handle('saveDocument', ({ documentId, expectedFingerprint, edit }) => {
    const doc = docs.get(documentId);
    if (!doc) {
      return {
        documentId,
        status: 'rejected',
        message: `Document "${documentId}" does not exist.`,
      };
    }
    if (options.readOnly) {
      return {
        documentId,
        status: 'rejected',
        message: 'Memory host is read-only.',
      };
    }
    if (compareFingerprint(expectedFingerprint, doc.fingerprint) === 'conflict') {
      return {
        documentId,
        status: 'conflict',
        message: 'The file changed on disk after it was opened.',
      };
    }

    let nextText: string;
    try {
      nextText = applyDocumentEdit(doc.text, edit);
    } catch (err) {
      return {
        documentId,
        status: 'rejected',
        message: (err as Error).message,
      };
    }

    const sizeCheck = validateDocumentByteSize(utf8ByteLength(nextText));
    if (!sizeCheck.ok) {
      return {
        documentId,
        status: 'rejected',
        message: sizeCheck.message,
      };
    }

    const nextFingerprint: Fingerprint = {
      mtimeMs: nextMtime(),
      byteSize: sizeCheck.actual,
    };
    doc.text = nextText;
    doc.fingerprint = nextFingerprint;
    stats.fileWrites += 1;

    return {
      documentId,
      status: 'saved',
      fingerprint: { ...nextFingerprint },
    };
  });

  host.handle('appData', (req) => {
    switch (req.op) {
      case 'get': {
        const key = req.key as string;
        if (!appDataStore.has(key)) return {};
        return { value: appDataStore.get(key) as string };
      }
      case 'put': {
        const key = req.key as string;
        const value = req.value as string;
        appDataStore.set(key, value);
        return { value, keys: [...appDataStore.keys()].sort() };
      }
      case 'delete': {
        appDataStore.delete(req.key as string);
        return { keys: [...appDataStore.keys()].sort() };
      }
      case 'clear': {
        appDataStore.clear();
        return { keys: [] };
      }
    }
  });

  host.handle('recentLedger', () => ({
    entries: recentEntries.map((entry) => ({
      entryId: entry.entryId,
      displayName: entry.displayName,
      redactedPath: entry.redactedPath,
      lastOpenedAt: entry.lastOpenedAt,
      missing: !docs.has(entry.entryId),
    })),
  }));

  return {
    shell,
    async openDocument(id: string, via: OpenVia = 'space'): Promise<DocumentOpened> {
      if (!docs.has(id)) {
        throw createCodedBridgeError('E_DOCUMENT_NOT_FOUND', `Document "${id}" does not exist.`);
      }
      const openedAt = new Date(nextMtime()).toISOString();
      const event: DocumentOpened = {
        documentId: id,
        displayName: id,
        redactedPath: id,
        openedAt,
        via,
      };
      const existingIdx = recentEntries.findIndex((entry) => entry.entryId === id);
      if (existingIdx >= 0) {
        recentEntries.splice(existingIdx, 1);
      }
      recentEntries.unshift({
        entryId: id,
        displayName: id,
        redactedPath: id,
        lastOpenedAt: openedAt,
      });
      await host.emit('documentOpened', event);
      return event;
    },
    selectionChanged(_ids: readonly string[]): void {
      // Selection changes never read documents or emit documentOpened events.
    },
    writeExternal(id: string, text: string): Fingerprint {
      const fp: Fingerprint = { mtimeMs: nextMtime(), byteSize: utf8ByteLength(text) };
      docs.set(id, { text, fingerprint: fp });
      return { ...fp };
    },
    deleteExternal(id: string): boolean {
      return docs.delete(id);
    },
    readDisk(id: string): string | undefined {
      return docs.get(id)?.text;
    },
    listFiles(): string[] {
      const files = [...docs.keys()];
      for (const key of appDataStore.keys()) {
        files.push(`appdata/${key}`);
      }
      return files.sort();
    },
    stats,
    dispose(): void {
      bridge.dispose();
    },
  };
}
