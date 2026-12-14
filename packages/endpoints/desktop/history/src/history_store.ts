import type { DocumentOpened } from '@fastmd/diagram-port';
import type { BridgeEndpoint } from '@fastmd/diagram-port/bridge';
import { containsSensitivePath, redactPath, safeDisplayName } from './redact.ts';
import {
  buildSearchIndexFromDocs,
  createSearchIndex,
  tokenizeDocumentInput,
} from './search_index.ts';
import type { IndexedDocEntry } from './search_index.ts';
import type {
  CreateHistoryOptions,
  HistoryClientLike,
  HistoryController,
  HistoryDiagnostics,
  HistoryEntry,
  HistoryPanelState,
  SearchHit,
  SearchIndex,
  SemanticRecallState,
  SerializedSearchIndex,
} from './types.ts';

export const HISTORY_ENTRIES_KEY = 'history.entries.v1';
export const HISTORY_INDEX_KEY = 'history.index.v1';
const DEFAULT_MAX_ENTRIES = 200;

interface StoredHistoryRecord {
  entryId: string;
  documentId: string;
  displayName: string;
  redactedPath: string;
  lastOpenedAt: string;
  via?: DocumentOpened['via'];
  missingFromLoad?: boolean;
}

function resolveEndpoint(client: HistoryClientLike | null | undefined): BridgeEndpoint | null {
  if (!client || typeof client !== 'object') {
    return null;
  }
  if ('endpoint' in client && client.endpoint && typeof client.endpoint === 'object') {
    return client.endpoint;
  }
  if (
    'request' in client &&
    typeof client.request === 'function' &&
    'on' in client &&
    typeof client.on === 'function'
  ) {
    return client as BridgeEndpoint;
  }
  return null;
}

function stableHash(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function deriveEntryId(documentId: string, redacted: string): string {
  if (!containsSensitivePath(documentId)) {
    return documentId;
  }
  const leaf = redacted.replace(/[^a-zA-Z0-9._-]+/g, '-').slice(0, 32) || 'doc';
  return `${leaf}-${stableHash(documentId)}`;
}

/**
 * Create a local offline history store that writes exclusively on `documentOpened` events,
 * indexes contents via Trie prefix + BM25, persists through bridge `appData`, and redacts paths.
 */
export function createHistory(options: CreateHistoryOptions = {}): HistoryController {
  const existsFn = options.exists;
  const maxEntries = Math.max(1, options.maxEntries ?? DEFAULT_MAX_ENTRIES);

  const panel: HistoryPanelState = { collapsed: true };
  const semanticRecall: SemanticRecallState = Object.freeze({
    enabled: false,
    reason: 'disabled-by-default-offline',
  });

  let endpoint: BridgeEndpoint | null = null;
  let unlistenOpened: (() => void) | null = null;
  let records: StoredHistoryRecord[] = [];
  const docStatsByEntryId = new Map<string, IndexedDocEntry>();
  let searchIndex: SearchIndex = createSearchIndex([]);
  let hydratedEndpoint: BridgeEndpoint | null = null;
  let opChain: Promise<void> = Promise.resolve();
  const listeners = new Set<() => void>();

  const notifyListeners = (): void => {
    for (const listener of [...listeners]) {
      listener();
    }
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = opChain.then(task, task);
    opChain = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  const rebuildIndexFromStats = (): void => {
    const docs: IndexedDocEntry[] = [];
    for (const rec of records) {
      const existing = docStatsByEntryId.get(rec.entryId);
      if (existing) {
        docs.push(existing);
      } else {
        const titleOnly = tokenizeDocumentInput({ id: rec.entryId, title: rec.displayName, body: '' });
        docStatsByEntryId.set(rec.entryId, titleOnly);
        docs.push(titleOnly);
      }
    }
    searchIndex = buildSearchIndexFromDocs(docs);
  };

  const persistState = async (activeEndpoint: BridgeEndpoint | null): Promise<void> => {
    if (!activeEndpoint || options.sessionOnly) {
      return;
    }
    const serializedRecords = records.map((rec) => ({
      entryId: rec.entryId,
      documentId: containsSensitivePath(rec.documentId) ? rec.redactedPath : rec.documentId,
      displayName: rec.displayName,
      redactedPath: rec.redactedPath,
      lastOpenedAt: rec.lastOpenedAt,
      ...(rec.via ? { via: rec.via } : {}),
    }));
    const serializedIndex = searchIndex.serialize();
    await activeEndpoint.request('appData', {
      op: 'put',
      key: HISTORY_ENTRIES_KEY,
      value: JSON.stringify(serializedRecords),
    });
    await activeEndpoint.request('appData', {
      op: 'put',
      key: HISTORY_INDEX_KEY,
      value: JSON.stringify(serializedIndex),
    });
  };

  const hydrateFromAppData = async (activeEndpoint: BridgeEndpoint): Promise<void> => {
    if(options.sessionOnly)return;
    try {
      const [entriesRes, indexRes] = await Promise.all([
        activeEndpoint.request('appData', { op: 'get', key: HISTORY_ENTRIES_KEY }),
        activeEndpoint.request('appData', { op: 'get', key: HISTORY_INDEX_KEY }),
      ]);

      if (entriesRes.value) {
        const parsed = JSON.parse(entriesRes.value) as unknown;
        if (Array.isArray(parsed)) {
          const loaded: StoredHistoryRecord[] = [];
          for (const item of parsed) {
            if (!item || typeof item !== 'object') {
              continue;
            }
            const raw = item as Record<string, unknown>;
            const docId = typeof raw.documentId === 'string' ? raw.documentId : '';
            const redacted = redactPath(
              typeof raw.redactedPath === 'string' ? raw.redactedPath : docId,
            );
            const display = safeDisplayName(
              typeof raw.displayName === 'string' ? raw.displayName : redacted,
              redacted,
            );
            const entryId =
              typeof raw.entryId === 'string' && raw.entryId.length > 0
                ? deriveEntryId(raw.entryId, redacted)
                : deriveEntryId(docId || display, redacted);
            const lastOpenedAt =
              typeof raw.lastOpenedAt === 'string' && raw.lastOpenedAt.length > 0
                ? raw.lastOpenedAt
                : new Date(0).toISOString();
            loaded.push({
              entryId,
              documentId: docId || redacted,
              displayName: display,
              redactedPath: redacted,
              lastOpenedAt,
              via: typeof raw.via === 'string' ? (raw.via as DocumentOpened['via']) : undefined,
            });
          }
          if (records.length === 0 && loaded.length > 0) {
            records = loaded.slice(0, maxEntries);
          }
        }
      }

      if (indexRes.value && records.length > 0 && docStatsByEntryId.size === 0) {
        const parsedIndex = JSON.parse(indexRes.value) as SerializedSearchIndex;
        if (parsedIndex && typeof parsedIndex === 'object' && Array.isArray(parsedIndex.docs)) {
          for (const item of parsedIndex.docs) {
            const tf = new Map<string, number>();
            for (const [term, count] of Object.entries(item.tf ?? {})) {
              if (typeof count === 'number' && count > 0) {
                tf.set(term, count);
              }
            }
            docStatsByEntryId.set(String(item.id), {
              id: String(item.id),
              dl: typeof item.dl === 'number' && item.dl >= 0 ? item.dl : 0,
              tf,
            });
          }
          rebuildIndexFromStats();
        }
      }
    } catch {
      // Corrupt or unavailable appData falls back cleanly to empty history.
    }
  };

  const handleDocumentOpened = async (opened: DocumentOpened): Promise<void> => {
    const activeEndpoint = endpoint;
    const redactedPath = redactPath(opened.redactedPath || opened.documentId);
    const displayName = safeDisplayName(opened.displayName, redactedPath);
    const entryId = deriveEntryId(opened.documentId, redactedPath);

    let loadedText: string | null = null;
    let missingFromLoad = false;
    if (activeEndpoint && !options.sessionOnly) {
      try {
        const loaded = await activeEndpoint.request('loadDocument', {
          documentId: opened.documentId,
        });
        if (typeof loaded?.text === 'string') {
          loadedText = loaded.text;
        }
      } catch {
        missingFromLoad = true;
      }
    }

    const existingIdx = records.findIndex(
      (r) => r.entryId === entryId || r.documentId === opened.documentId,
    );
    if (existingIdx >= 0) {
      records.splice(existingIdx, 1);
    }

    records.unshift({
      entryId,
      documentId: opened.documentId,
      displayName,
      redactedPath,
      lastOpenedAt: opened.openedAt,
      via: opened.via,
      missingFromLoad,
    });

    if (records.length > maxEntries) {
      const trimmed = records.splice(maxEntries);
      for (const old of trimmed) {
        docStatsByEntryId.delete(old.entryId);
      }
    }

    if (loadedText !== null || !docStatsByEntryId.has(entryId)) {
      docStatsByEntryId.set(
        entryId,
        tokenizeDocumentInput({
          id: entryId,
          title: displayName,
          body: loadedText ?? '',
        }),
      );
    }
    rebuildIndexFromStats();
    await persistState(activeEndpoint);
    notifyListeners();
  };

  const bindEndpoint = (nextEndpoint: BridgeEndpoint): boolean => {
    if (endpoint === nextEndpoint && unlistenOpened !== null) {
      return false;
    }
    unlistenOpened?.();
    unlistenOpened = null;
    endpoint = nextEndpoint;
    unlistenOpened = nextEndpoint.on('documentOpened', (opened) =>
      enqueue(() => handleDocumentOpened(opened)),
    );
    return true;
  };

  const attach = async (clientOrEndpoint: HistoryClientLike): Promise<void> => {
    const nextEndpoint = resolveEndpoint(clientOrEndpoint);
    if (!nextEndpoint) {
      throw new TypeError('history.attach requires a BridgeEndpoint or HostClient.');
    }
    bindEndpoint(nextEndpoint);
    await enqueue(async () => {
      if (hydratedEndpoint !== nextEndpoint) {
        hydratedEndpoint = nextEndpoint;
        await hydrateFromAppData(nextEndpoint);
      }
    });
    notifyListeners();
  };

  const initialEndpoint = resolveEndpoint(options.client);
  if (initialEndpoint) {
    bindEndpoint(initialEndpoint);
    void enqueue(async () => {
      if (hydratedEndpoint !== initialEndpoint) {
        hydratedEndpoint = initialEndpoint;
        await hydrateFromAppData(initialEndpoint);
        notifyListeners();
      }
    });
  }

  return {
    panel,
    semanticRecall,
    attach,
    async entries(): Promise<HistoryEntry[]> {
      return enqueue(async () => {
        const out: HistoryEntry[] = [];
        for (const rec of records) {
          let missing = Boolean(rec.missingFromLoad);
          if (existsFn) {
            missing = !(await existsFn(rec.documentId));
          }
          out.push({
            entryId: rec.entryId,
            displayName: rec.displayName,
            redactedPath: rec.redactedPath,
            lastOpenedAt: rec.lastOpenedAt,
            missing,
            ...(rec.via ? { via: rec.via } : {}),
          });
        }
        return out;
      });
    },
    async clear(): Promise<void> {
      await enqueue(async () => {
        records = [];
        docStatsByEntryId.clear();
        searchIndex = createSearchIndex([]);
        if (endpoint && !options.sessionOnly) {
          await endpoint.request('appData', { op: 'delete', key: HISTORY_ENTRIES_KEY });
          await endpoint.request('appData', { op: 'delete', key: HISTORY_INDEX_KEY });
        }
      });
      notifyListeners();
    },
    async search(text: string, k = 5): Promise<SearchHit[]> {
      return enqueue(async () => searchIndex.query(text, k));
    },
    async diagnostics(): Promise<HistoryDiagnostics> {
      return enqueue(async () => {
        const entryList: HistoryDiagnostics['entries'] = [];
        for (const rec of records) {
          let missing = Boolean(rec.missingFromLoad);
          if (existsFn) {
            missing = !(await existsFn(rec.documentId));
          }
          const redacted = redactPath(rec.redactedPath);
          entryList.push({
            entryId: redactPath(rec.entryId, redacted),
            displayName: safeDisplayName(rec.displayName, redacted),
            redactedPath: redacted,
            lastOpenedAt: rec.lastOpenedAt,
            missing,
          });
        }
        return {
          entryCount: records.length,
          indexedTermCount: searchIndex.termCount(),
          storageKeys: records.length > 0 ? [HISTORY_ENTRIES_KEY, HISTORY_INDEX_KEY] : [],
          collapsed: panel.collapsed,
          semanticRecallEnabled: semanticRecall.enabled,
          entries: entryList,
        };
      });
    },
    setCollapsed(collapsed: boolean): void {
      panel.collapsed = Boolean(collapsed);
      notifyListeners();
    },
    toggleCollapsed(): boolean {
      panel.collapsed = !panel.collapsed;
      notifyListeners();
      return panel.collapsed;
    },
    getDocumentId(entryId: string): string | null {
      return records.find((rec) => rec.entryId === entryId)?.documentId ?? null;
    },
    async removeEntry(entryId: string): Promise<void> {
      await enqueue(async () => {
        const next = records.filter((rec) => rec.entryId !== entryId);
        if (next.length === records.length) {
          return;
        }
        records = next;
        docStatsByEntryId.delete(entryId);
        rebuildIndexFromStats();
        if (records.length === 0 && endpoint && !options.sessionOnly) {
          await endpoint.request('appData', { op: 'delete', key: HISTORY_ENTRIES_KEY });
          await endpoint.request('appData', { op: 'delete', key: HISTORY_INDEX_KEY });
        } else {
          await persistState(endpoint);
        }
      });
      notifyListeners();
    },
    onChange(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    dispose(): void {
      unlistenOpened?.();
      unlistenOpened = null;
      listeners.clear();
    },
  };
}
