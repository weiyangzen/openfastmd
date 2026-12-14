import {
  DocumentNavStack,
  SnapshotCache,
  classifyLink,
  snapshotKey,
  type NavDocument,
  type ScrollAnchor,
} from "@fastmd/diagram-port/navigation";
import type { Polarity } from "@fastmd/diagram-port";
import { prepareReader, renderMarkdown, type RenderMarkdownResult } from "@fastmd/ui-host/reader";
import type { ShellMountOptions, ShellState } from "./types";
import { createHash } from "./browser_crypto_shim";

export class AppearanceStore {
  polarity?: Polarity;
  update(next: Polarity, broadcast: (next: Polarity) => void) {
    if (this.polarity === next) return;
    this.polarity = next;
    document.body.dataset.backgroundMode = next === "dark" ? "black" : "white";
    broadcast(next);
  }
}

export class ViewportStore {
  private resize?: ResizeObserver;
  private frame = 0;
  private settle?: AbortController;
  private root: HTMLElement;
  private height = 0;
  private width = 0;
  constructor(root: HTMLElement, shell: HTMLElement) {
    this.root = root;
    if (typeof ResizeObserver === "undefined") return;
    this.resize = new ResizeObserver((entries) => {
      for (const e of entries) {
        if (e.target === root) {
          this.width = e.contentRect.width;
          shell.dataset.readerWidth = String(this.width);
        } else {
          this.height = e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height;
          shell.style.setProperty("--header-height", this.height + "px");
        }
      }
    });
    this.resize.observe(root);
    this.resize.observe(shell.querySelector(".toolbar")!);
  }
  capture(): ScrollAnchor {
    const blocks = this.root.children;
    let lo = 0,
      hi = blocks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (blocks[mid].getBoundingClientRect().bottom <= this.height) lo = mid + 1;
      else hi = mid;
    }
    const blockIndex = Math.max(0, Math.min(lo, blocks.length - 1));
    const block = blocks[blockIndex] as HTMLElement | undefined;
    return {
      blockIndex,
      blockId: block?.dataset.blockId,
      occurrence: 0,
      layoutKey: [this.width, window.devicePixelRatio, document.dir].join("/"),
      offsetPx: (this.height - (block?.getBoundingClientRect().top ?? 0)) * window.devicePixelRatio,
      fallbackY: window.scrollY,
    };
  }
  restore(anchor?: ScrollAnchor, fragment = "") {
    cancelAnimationFrame(this.frame);
    this.settle?.abort();
    const controller = (this.settle = new AbortController());
    const { signal } = controller;
    const stop = () => controller.abort();
    const align = () => {
      if (signal.aborted) return;
      if (fragment && this.seek(fragment)) return;
      const candidate = anchor && (this.root.children[anchor.blockIndex] as HTMLElement | undefined);
      const block = !anchor?.blockId || candidate?.dataset.blockId === anchor.blockId ? candidate : undefined;
      const y = block
        ? window.scrollY + block.getBoundingClientRect().top - this.height + anchor!.offsetPx / window.devicePixelRatio
        : (anchor?.fallbackY ?? 0);
      if (Math.abs(window.scrollY - y) > 0.25) window.scrollTo({ top: Math.max(0, y), behavior: "instant" });
    };
    this.frame = requestAnimationFrame(align);
    if (!anchor && !fragment) return;
    for (const event of ["keydown", "pointerdown", "wheel", "touchstart"])
      window.addEventListener(event, stop, { signal, passive: true, capture: true });
    const adjust = () => {
      if (signal.aborted) return;
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(align);
    };
    this.root.addEventListener("load", adjust, { signal, capture: true });
    void document.fonts?.ready.then(adjust);
    const timer = setTimeout(stop, 2000);
    signal.addEventListener("abort", () => clearTimeout(timer), { once: true });
  }
  seek(fragment: string) {
    const target =
      document.getElementById("fm-heading-" + fragment.toLowerCase()) ??
      (/^fn(?:ref)?\d+(?::\d+)?$/.test(fragment) ? document.getElementById(fragment) : null);
    if (!target || !this.root.contains(target)) return false;
    target.scrollIntoView?.({ block: "start" });
    return true;
  }
  dispose() {
    this.settle?.abort();
    this.resize?.disconnect();
    cancelAnimationFrame(this.frame);
  }
}

type Snapshot = { rendered: RenderMarkdownResult; bytes: number; scenes: Map<number, unknown> };
type Prepared = { state: ShellState; rendered: RenderMarkdownResult; key: string };
type Loader = (signal: AbortSignal) => Promise<ShellState>;
export interface NavigationHost {
  options: ShellMountOptions;
  viewport: ViewportStore;
  dirty(): boolean;
  saving(): boolean;
  save(): Promise<boolean>;
  commit(state: ShellState, rendered: RenderMarkdownResult): Promise<void>;
  directions(back: boolean, forward: boolean, busy: boolean): void;
  error(text: string): void;
  openPeer(href: string): Promise<boolean>;
  source(): ShellState;
}
function confirmDeparture(
  root: HTMLElement,
  signal: AbortSignal,
  canSave: boolean,
): Promise<"save" | "discard" | "cancel"> {
  const dialog = document.createElement("dialog");
  if (!dialog.showModal) {
    const answer = window
      .prompt("Unsaved changes. Type Save or Discard to leave, or Cancel to stay.", "Cancel")
      ?.trim()
      .toLowerCase();
    return Promise.resolve(answer === "discard" || (answer === "save" && canSave) ? answer : "cancel");
  }
  return new Promise((resolve) => {
    dialog.setAttribute("aria-label", "Unsaved changes");
    dialog.dataset.dirtyPrompt = "";
    const text = document.createElement("p");
    text.textContent = canSave
      ? "Save changes before leaving?"
      : "Discard these changes? You cannot save to the original file.";
    dialog.append(text);
    const finish = (choice: "save" | "discard" | "cancel") => {
      signal.removeEventListener("abort", cancel);
      dialog.close();
      dialog.remove();
      resolve(choice);
    };
    const cancel = () => finish("cancel");
    dialog.oncancel = cancel;
    for (const id of ["cancel", "save", "discard"] as const) {
      const button = document.createElement("button");
      button.textContent = id[0].toUpperCase() + id.slice(1);
      button.disabled = id === "save" && !canSave;
      button.onclick = () => finish(id);
      dialog.append(button);
    }
    signal.addEventListener("abort", cancel, { once: true });
    root.closest(".shell")!.append(dialog);
    dialog.showModal();
  });
}
export class DocumentStore {
  epoch = 0;
  rendered?: RenderMarkdownResult;
  private cache = new SnapshotCache<Snapshot>();
  private activeKey?: string;
  scene(index: number) {
    return this.activeKey ? this.cache.get(this.activeKey)?.scenes.get(index) : undefined;
  }
  retain(index: number, scene: unknown, bytes: number) {
    const key = this.activeKey;
    if (!key || bytes <= 0 || !Number.isSafeInteger(bytes)) return;
    const snapshot = this.cache.get(key);
    if (!snapshot || snapshot.scenes.has(index) || snapshot.bytes + bytes > 16 * 1024 * 1024) return;
    snapshot.scenes.set(index, scene);
    snapshot.bytes += bytes;
    this.cache.put(key, snapshot, snapshot.bytes);
  }
  invalidateActive() {
    if (this.activeKey) this.cache.delete(this.activeKey);
    this.activeKey = undefined;
  }
  private pending?: Prepared;
  private host: NavigationHost;
  readonly stack: DocumentNavStack;
  private busy = false;
  get transitioning() {
    return this.busy;
  }
  private disposed = false;
  private readonly life = new AbortController();
  private saved = false;
  private peerQueue = Promise.resolve();
  constructor(host: NavigationHost, root: HTMLElement) {
    this.host = host;
    this.stack = new DocumentNavStack({
      capture: () => host.viewport.capture(),
      dirty: () => host.dirty(),
      saving: () => host.saving(),
      prompt: host.options.promptDirty ?? (() => confirmDeparture(root, this.life.signal, !!host.source().writable)),
      save: async () => (this.saved = await host.save()),
      restore: async (visit, signal) => {
        if (!host.options.restoreDocument) throw Error("Document access is unavailable.");
        const state = await host.options.restoreDocument(visit.documentKey, signal);
        return this.prepare(state, signal);
      },
    });
    const activate = (event: Event) => {
      const a = (event.target as Element)?.closest("a");
      if (!a) return;
      if (event instanceof KeyboardEvent && event.key !== "Enter") return;
      event.preventDefault();
      if (a.closest(".diagram-card") || (event instanceof MouseEvent && event.detail > 1)) return;
      const raw = a.dataset.linkId != null ? this.rendered?.links[Number(a.dataset.linkId)] : a.getAttribute("href");
      if (raw && (a.dataset.linkId != null || raw.startsWith("#"))) void this.follow(raw);
    };
    for (const name of ["click", "auxclick", "keydown"])
      root.addEventListener(name, activate, { signal: this.life.signal });
  }
  private async follow(raw: string) {
    const host = this.host;
    const link = classifyLink(raw);
    if (link.type === "anchor") {
      if (!host.viewport.seek(link.fragment)) host.error("Heading not found.");
      return;
    }
    if (link.type === "external") {
      if (window.confirm("Open this address in your browser?\n" + link.href))
        window.open(link.href, "_blank", "noopener,noreferrer");
      return;
    }
    if (link.type !== "nested") {
      host.error("Only relative Markdown links can be opened here.");
      return;
    }
    const source = host.source();
    if (host.options.resolveNested) {
      await this.move(
        "nested",
        (signal) => host.options.resolveNested!(raw, source.documentId ?? "", signal),
        link.fragment,
        raw,
      );
    } else {
      const revision = this.epoch;
      this.peerQueue = this.peerQueue.then(async () => {
        if (this.disposed || revision !== this.epoch || source.documentId !== host.source().documentId) return;
        const opened = await host.openPeer(raw).catch(() => false);
        if (!opened && !this.disposed && revision === this.epoch) host.error("Could not open this Markdown link.");
      });
    }
  }
  private async prepare(state: ShellState, signal: AbortSignal) {
    signal.throwIfAborted();
    const id = state.documentId;
    if (!id) throw Error("Missing document identity.");
    const doc: NavDocument = {
      documentKey: id,
      uri: id,
      displayName: state.documentTitle,
      revision: state.contentDigest ?? createHash("sha256").update(state.markdown).digest(),
      access: state.writable ? "write" : "read",
      grantRef: state.grantRef,
    };
    const key = snapshotKey(doc, "markdown-2", JSON.stringify([1, state.contentBaseUrl]));
    const cached = this.cache.get(key);
    if (!cached) await prepareReader(state.markdown);
    signal.throwIfAborted();
    const rendered =
      cached?.rendered ?? renderMarkdown(state.markdown, { interactive: true, baseHref: state.contentBaseUrl });
    if (!cached) {
      const units =
        state.markdown.length +
        rendered.html.length +
        rendered.diagramSlots.reduce((n, s) => n + s.source.length + 128, 0) +
        rendered.links.reduce((n, l) => n + l.length + 32, 0);
      const bytes = 256 + 2 * units;
      this.cache.put(key, { rendered, bytes, scenes: new Map() }, bytes);
    }
    this.pending = { state, rendered, key };
    return doc;
  }
  async move(kind: "root" | "nested" | "back" | "forward", load?: Loader, fragment = "", link = "") {
    if (this.busy || this.disposed) return false;
    this.busy = true;
    this.saved = false;
    const s = this.stack;
    this.host.directions(s.canGoBack, s.canGoForward, true);
    try {
      const target = async (signal: AbortSignal) => {
        if (this.saved && link && !this.rendered?.links.includes(link)) throw Error("Link changed. Select it again.");
        return this.prepare(await load!(signal), signal);
      };
      const ok = await (kind === "root"
        ? s.openRoot(target)
        : kind === "nested"
          ? s.navigateNested(target)
          : kind === "back"
            ? s.goBack()
            : s.goForward());
      if (!ok || !this.pending || this.disposed) return false;
      const { state, rendered, key } = this.pending;
      this.activeKey = key;
      const committed = this.host.commit(state, rendered);
      this.host.viewport.restore(kind === "root" || kind === "nested" ? undefined : s.current.anchor, fragment);
      await committed;
      if (this.disposed) return false;
      return true;
    } catch (e) {
      if (!this.disposed && !(e instanceof DOMException && e.name === "AbortError"))
        this.host.error(
          e instanceof DOMException
            ? "Document unavailable. Check file access."
            : e instanceof Error
              ? e.message
              : "Document unavailable.",
        );
      return false;
    } finally {
      this.pending = undefined;
      this.busy = false;
      if (!this.disposed) this.host.directions(s.canGoBack, s.canGoForward, false);
    }
  }
  onMemoryPressure() {
    this.stack.cancel();
    this.cache.onMemoryPressure();
  }
  dispose() {
    this.disposed = true;
    this.life.abort();
    this.stack.cancel();
    this.onMemoryPressure();
    this.epoch++;
  }
}
