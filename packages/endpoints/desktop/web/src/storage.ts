import type { AppDataRequest } from '@fastmd/diagram-port';
import type { AppDataResponse } from '@fastmd/diagram-port/bridge';
import type { StorageLike } from './types.ts';

const DEFAULT_STORAGE_PREFIX = 'fastmd.web.appdata.';
const INDEX_KEY_SUFFIX = '__index__';

export interface BrowserAppDataStore {
  handle(request: AppDataRequest): AppDataResponse;
  keys(): string[];
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return map.get(key) ?? null;
    },
    setItem(key: string, value: string): void {
      map.set(key, String(value));
    },
    removeItem(key: string): void {
      map.delete(key);
    },
  };
}

function resolveStorage(provided?: StorageLike | null): StorageLike {
  if (
    provided &&
    typeof provided.getItem === 'function' &&
    typeof provided.setItem === 'function' &&
    typeof provided.removeItem === 'function'
  ) {
    return provided;
  }

  try {
    const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
    if (
      candidate &&
      typeof candidate.getItem === 'function' &&
      typeof candidate.setItem === 'function' &&
      typeof candidate.removeItem === 'function'
    ) {
      const probeKey = `${DEFAULT_STORAGE_PREFIX}__probe__`;
      candidate.setItem(probeKey, '1');
      candidate.removeItem(probeKey);
      return candidate;
    }
  } catch {
    // Private browsing or sandboxed contexts fall back to session memory.
  }

  return createMemoryStorage();
}

/**
 * Create a browser `appData` store over a `localStorage`-compatible `{ getItem, setItem, removeItem }`
 * backend (or an in-memory fallback when no persistent browser storage is accessible).
 */
export function createBrowserAppDataStore(
  providedStorage?: StorageLike | null,
  prefix: string = DEFAULT_STORAGE_PREFIX,
): BrowserAppDataStore {
  const storage = resolveStorage(providedStorage);
  const indexKey = `${prefix}${INDEX_KEY_SUFFIX}`;

  const readIndex = (): Set<string> => {
    const keys = new Set<string>();
    try {
      const raw = storage.getItem(indexKey);
      if (!raw) return keys;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (typeof item === 'string' && item.length > 0) {
            keys.add(item);
          }
        }
      }
    } catch {
      // Ignore corrupt index entries and rebuild from active writes.
    }
    return keys;
  };

  const writeIndex = (keys: Set<string>): void => {
    const sorted = [...keys].sort();
    try {
      if (sorted.length === 0) {
        storage.removeItem(indexKey);
      } else {
        storage.setItem(indexKey, JSON.stringify(sorted));
      }
    } catch {
      // Ignore storage quota errors on the auxiliary key index.
    }
  };

  const trackedKeys = readIndex();

  const currentKeys = (): string[] => {
    const merged = new Set<string>([...trackedKeys, ...readIndex()]);
    const present: string[] = [];
    for (const key of merged) {
      try {
        if (storage.getItem(`${prefix}${key}`) !== null) {
          present.push(key);
        } else {
          trackedKeys.delete(key);
        }
      } catch {
        // Ignore storage read failures for individual keys.
      }
    }
    return present.sort();
  };

  return {
    keys: currentKeys,
    handle(request: AppDataRequest): AppDataResponse {
      switch (request.op) {
        case 'get': {
          const key = request.key as string;
          try {
            const val = storage.getItem(`${prefix}${key}`);
            if (val === null) return {};
            trackedKeys.add(key);
            return { value: val };
          } catch {
            return {};
          }
        }
        case 'put': {
          const key = request.key as string;
          const value = String(request.value ?? '');
          storage.setItem(`${prefix}${key}`, value);
          trackedKeys.add(key);
          writeIndex(trackedKeys);
          return { value, keys: currentKeys() };
        }
        case 'delete': {
          const key = request.key as string;
          try {
            storage.removeItem(`${prefix}${key}`);
          } catch {
            // Ignore remove failures.
          }
          trackedKeys.delete(key);
          writeIndex(trackedKeys);
          return { keys: currentKeys() };
        }
        case 'clear': {
          const all = new Set<string>([...trackedKeys, ...readIndex()]);
          for (const key of all) {
            try {
              storage.removeItem(`${prefix}${key}`);
            } catch {
              // Ignore remove failures.
            }
          }
          trackedKeys.clear();
          try {
            storage.removeItem(indexKey);
          } catch {
            // Ignore remove failures.
          }
          return { keys: [] };
        }
      }
    },
  };
}
