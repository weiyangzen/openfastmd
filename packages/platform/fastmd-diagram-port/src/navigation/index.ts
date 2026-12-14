export * from './links.ts';

export interface ScrollAnchor {
  blockIndex: number;
  offsetPx: number;
  blockId?: string;
  occurrence?: number;
  layoutKey?: string;
  fallbackY?: number;
}
export interface NavDocument {
  documentKey: string;
  uri: string;
  displayName: string;
  revision: string;
  grantRef?: string;
  access: 'read' | 'write';
}
export type NavEntry = Readonly<
  NavDocument & {
    visitId: string;
    anchor: Readonly<ScrollAnchor>;
  }
>;
export type NavIntent = 'root' | 'nested' | 'back' | 'forward' | 'close';
export interface NavigationGuard {
  dirty(): boolean;
  saving?(): boolean;
  prompt(): Promise<'save' | 'discard' | 'cancel'>;
  save(): Promise<boolean>;
  capture(): ScrollAnchor;
  restore?(entry: NavEntry, signal: AbortSignal): Promise<NavDocument>;
}
type Target = NavDocument | ((signal: AbortSignal) => Promise<NavDocument>);
const origin = { blockIndex: 0, offsetPx: 0 };
const clean: NavigationGuard = {
  dirty: () => false,
  prompt: async () => 'cancel',
  save: async () => false,
  capture: () => origin,
};

function capture(anchor: ScrollAnchor) {
  if (!Number.isSafeInteger(anchor.blockIndex) || anchor.blockIndex < 0 || !Number.isFinite(anchor.offsetPx))
    throw new RangeError('Invalid scroll anchor');
  return Object.freeze({ ...anchor });
}

/** One writer. Only publish after all fallible work, including permission checks, has succeeded. */
export class DocumentNavStack {
  #entries: readonly NavEntry[] = Object.freeze([]);
  #cursor = -1;
  #epoch = 0;
  #pending?: AbortController;
  #guard: NavigationGuard;
  constructor(guard: NavigationGuard = clean) {
    this.#guard = guard;
  }
  get entries() {
    return this.#entries;
  }
  get cursor() {
    return this.#cursor;
  }
  get epoch() {
    return this.#epoch;
  }
  get current() {
    return this.entries[this.cursor];
  }
  get busy() {
    return !!this.#pending;
  }
  get canGoBack() {
    return this.cursor > 0;
  }
  get canGoForward() {
    return this.cursor >= 0 && this.cursor + 1 < this.entries.length;
  }

  openRoot(target: Target) {
    return this.#move('root', target);
  }
  navigateNested(target: Target) {
    return this.#move('nested', target);
  }
  goBack() {
    return this.#move('back');
  }
  goForward() {
    return this.#move('forward');
  }
  closeReader() {
    return this.#move('close');
  }
  cancel() {
    ++this.#epoch;
    this.#pending?.abort();
    this.#pending = undefined;
  }
  async #move(intent: NavIntent, target?: Target): Promise<boolean> {
    const guard = this.#guard;
    if (
      this.busy ||
      guard.saving?.() ||
      (!this.current && intent !== 'root') ||
      (intent === 'back' && !this.canGoBack) ||
      (intent === 'forward' && !this.canGoForward)
    )
      return false;
    if (intent === 'nested' && this.cursor >= 255) throw new RangeError('History full. Open a new root.');
    const operation = (this.#pending = new AbortController());
    const { signal } = operation;
    const epoch = ++this.#epoch;
    try {
      if (guard.dirty()) {
        const answer = await guard.prompt();
        if (signal.aborted || answer === 'cancel') return false;
        if (answer === 'save' && !(await guard.save())) return false;
      }
      if (signal.aborted || guard.saving?.()) return false;
      const next = this.entries.slice();
      let cursor = this.cursor;
      const depart = () => {
        if (this.current)
          next[this.cursor] = Object.freeze({ ...this.current, anchor: capture(guard.capture()) });
      };
      if (intent === 'close') {
        next.length = 0;
        cursor = -1;
      } else if (target) {
        const doc = typeof target === 'function' ? await target(signal) : target;
        if (signal.aborted || !doc.documentKey || !doc.revision) return false;
        depart();
        next.length = intent === 'root' ? 0 : cursor + 1;
        cursor = next.length;
        next.push(Object.freeze({ ...doc, visitId: crypto.randomUUID(), anchor: capture(origin) }));
      } else {
        cursor += intent === 'back' ? -1 : 1;
        const visit = next[cursor];
        const verified = guard.restore ? await guard.restore(visit, signal) : visit;
        if (signal.aborted || !verified.revision || verified.documentKey !== visit.documentKey) return false;
        depart();
        next[cursor] = Object.freeze({ ...visit, ...verified, visitId: visit.visitId, anchor: visit.anchor });
      }
      if (this.epoch !== epoch || signal.aborted) return false;
      this.#entries = Object.freeze(next);
      this.#cursor = cursor;
      return true;
    } finally {
      if (this.#pending === operation) this.#pending = undefined;
    }
  }
}

export function snapshotKey(doc: NavDocument, parserVersion: string, metricsVersion: string) {
  return JSON.stringify([
    doc.documentKey,
    doc.grantRef,
    doc.access,
    doc.revision,
    parserVersion,
    metricsVersion,
  ]);
}

/** Charge the whole document version, including any retained scenes, as one entry. */
export class SnapshotCache<T> {
  #lru = new Map<string, { value: T; bytes: number }>();
  #bytes = 0;
  get size() {
    return this.#lru.size;
  }
  get bytes() {
    return this.#bytes;
  }
  get(key: string) {
    const hit = this.#lru.get(key);
    if (!hit) return;
    this.#lru.delete(key);
    this.#lru.set(key, hit);
    return hit.value;
  }
  put(key: string, value: T, bytes: number) {
    if (!Number.isSafeInteger(bytes) || bytes <= 0) throw new RangeError('Invalid snapshot size');
    this.delete(key);
    if (bytes > 16 * 1024 * 1024) return false;
    while (this.size >= 8 || this.bytes + bytes > 16 * 1024 * 1024) this.delete(this.#lru.keys().next().value!);
    this.#bytes += bytes;
    this.#lru.set(key, { value, bytes });
    return true;
  }
  delete(key: string) {
    this.#bytes -= this.#lru.get(key)?.bytes ?? 0;
    this.#lru.delete(key);
  }
  onMemoryPressure() {
    this.#lru.clear();
    this.#bytes = 0;
  }
}
