import type { DiagramSurfacePort, Polarity } from "@fastmd/diagram-port";
import { ReaderEditor } from "./reader_editor";
import type { HistoryController, HistoryEntry } from "@fastmd/history";
import { prepareReader, highlightCode, type DiagramSlot } from "@fastmd/ui-host/reader";
import { bootstrapShell, createShellBridge } from "./bridge";
import { connectReader } from "./reader_session";
import type { ShellBridge } from "./bridge";
import { WIDTH_TIERS } from "./constants";
import { DiagramSlotManager } from "./diagram_host";
import { demoBootstrapPayload } from "./fixtures";
import { HistoryPanelController } from "./history";
import {
  clearOffscreenRenderStages,
  createOffscreenRenderStage,
  createReaderHostBindings,
  formatExportSavedNotice,
  pulseWidthTransitionDom,
  renderShellTemplate,
  revealActionLabelForPlatform,
  syncCapabilitySummaryDom,
  syncStatusBannerDom,
  syncWidthChromeDom,
  type StatusBannerAction,
} from "./app_chrome_helpers";
import { renderMarkdown, type RenderMarkdownResult } from "@fastmd/ui-host/reader";
import { ChromeStore } from "./reader_chrome";
import { AppearanceStore, DocumentStore, ViewportStore } from "./reader_stores";
import { installInput } from "./reader_input";
import { isTauriRuntime } from "./bridge";
import { DocumentSearchController, renderQuietReaderState } from "./reader-chrome";
import type { ReaderChromeState } from "./reader-chrome";
import { normalizeWheelScrollDelta, resolvePagedScrollTargets } from "./scroll";
import type { PagedScrollPlan } from "./scroll";
import type {
  BootstrapPayload,
  CloseReason,
  CloseRequest,
  HostCapabilities,
  ShellMountOptions,
  ShellState,
} from "./types";

export { normalizeWheelScrollDelta, resolvePagedScrollTargets };
export type { PagedScrollPlan };

export class PreviewShellApp {
  private readonly container: HTMLElement;
  private readonly bridge: ShellBridge;
  private readonly diagramManager: DiagramSlotManager;
  private readonly options: ShellMountOptions;

  private shellState: ShellState;
  private hostCapabilities: HostCapabilities;
  private readerState: ReaderChromeState = { kind: "ready" };
  private shellNode!: HTMLElement;
  private toolbarNode!: HTMLElement;
  private renderStageHost!: HTMLElement;
  private readerStateNode!: HTMLElement;
  private renderRoot!: HTMLElement;
  private overlayHostNode!: HTMLElement;
  private expandedOverlayNode!: HTMLElement;
  private documentTitleNode!: HTMLElement;
  private widthLabelNode!: HTMLElement;
  private statusBannerNode!: HTMLElement;
  private capabilitySummaryNode!: HTMLElement;
  private pinToggleNode!: HTMLButtonElement;
  private searchBar!: DocumentSearchController;
  private historyPanel!: HistoryPanelController;

  private editor!: ReaderEditor;
  private get editing() {
    return this.editor.editing;
  }
  private get saving() {
    return this.editor.saving;
  }
  private get localDirty() {
    return this.editor.localDirty;
  }
  private chrome!: ChromeStore;
  private docs!: DocumentStore;
  private viewport!: ViewportStore;
  private appearance = new AppearanceStore();
  private nativeMode: ShellState["backgroundMode"];
  private syncingMode = false;
  private readonly surfaceKind: "desktop" | "mobile" | "web";
  private destroyed = false;
  private openGeneration = 0;
  private get pinned() {
    return this.chrome.pinned;
  }
  private set pinned(value: boolean) {
    this.chrome.pinned = value;
  }
  private transientStatus: string | null = null;
  private statusAction: StatusBannerAction | null = null;
  private lastSlots: DiagramSlot[] = [];
  private unlistenFns: Array<() => void> = [];

  private readonly onDoubleClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element) || this.docs.transitioning || this.editing || this.saving) {
      return;
    }
    if (
      target.closest(
        ".diagram-expanded-overlay, .diagram-card-bar, .reader-overlay-host, button, a, input, textarea, select",
      )
    ) {
      return;
    }
    const diagramSlot = target.closest<HTMLElement>(".diagram-slot[data-diagram-index]");
    if (diagramSlot) {
      const idx = Number.parseInt(diagramSlot.dataset.diagramIndex || "", 10);
      const slot = this.lastSlots.find((s) => s.index === idx);
      if (slot) {
        void this.editor.editDiagramSlot(slot);
        return;
      }
    }
    if (this.hostCapabilities.platformId === "ios") {
      return;
    }
    const blockNode = target.closest(".md-block");
    if (!(blockNode instanceof HTMLElement)) {
      return;
    }
    void this.editor.enterEdit(blockNode);
  };

  private readonly onToolbarClick = (event: MouseEvent) => {
    if (!(event.target instanceof Element)) return;
    const action = event.target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "back" || action === "forward") void this.docs.move(action);
    if (action === "width-prev" || action === "width-next")
      void this.handleWidthDelta(action === "width-prev" ? -1 : 1);
    if (action === "theme-toggle") this.handleBackgroundToggle();
    if (action === "search-toggle") this.searchBar.toggle();
    if (action === "history-toggle") this.toggleHistory();
    if (action === "pin-toggle") void this.setPinned(!this.pinned);
  };

  private readonly onToolbarMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || !this.hostCapabilities.windowDragSupported) {
      return;
    }
    if (event.target instanceof Element && event.target.closest("[data-no-window-drag], [data-pin-control], button, summary")) {
      return;
    }
    event.preventDefault();
    void this.bridge.startPreviewWindowDrag();
  };

  constructor(
    container: HTMLElement,
    bootstrapPayload: BootstrapPayload = demoBootstrapPayload,
    options: ShellMountOptions = {},
  ) {
    this.container = container;
    this.options = options;
    this.shellState = {
      ...bootstrapPayload.shellState,
      widthTiers:
        Array.isArray(bootstrapPayload.shellState.widthTiers) && bootstrapPayload.shellState.widthTiers.length > 0
          ? bootstrapPayload.shellState.widthTiers
          : WIDTH_TIERS,
    };
    this.nativeMode = this.shellState.backgroundMode;
    this.hostCapabilities = { ...bootstrapPayload.hostCapabilities };
    this.shellState.revision ??= bootstrapPayload.revision;
    const platform = this.hostCapabilities.platformId;
    this.surfaceKind =
      options.hostSurface ??
      (platform === "web" ? "web" : platform === "ios" || platform === "android" ? "mobile" : "desktop");

    this.bridge = createShellBridge({
      session: bootstrapPayload,
      documentId: this.shellState.documentId,
      endpoint: options.endpoint,
      client: options.client,
    });

    const initialSurface = options.surface ?? null;
    this.diagramManager = new DiagramSlotManager({
      surface: initialSurface,
      prepareFirst: options.prepareFirst,
      cache:
        this.surfaceKind === "desktop"
          ? undefined
          : {
              get: (index) => this.docs.scene(index),
              put: (index, scene, bytes) => this.docs.retain(index, scene, bytes),
            },
      writable: () => this.hostCapabilities.canPersistPreviewEdits,
      getPolarity: () => this.currentPolarity(),
      onEditSource: (slot) => void this.editor.editDiagramSlot(slot),
      onPatch: (patch) => this.editor.handleDiagramPatch(patch),
      onExpandedChange: (expanded) => {
        if (expanded) this.historyPanel.setOpen(false);
        this.shellNode?.classList.toggle("has-expanded-diagram", expanded);
        this.renderRoot.inert = expanded;
      },
    });

    this.container.innerHTML = this.template();
    this.captureDom();
    this.chrome = new ChromeStore(this.toolbarNode, this.surfaceKind);
    this.pinned = Boolean(this.shellState.pinned);
    this.viewport = new ViewportStore(this.renderRoot, this.shellNode);
    const app = this;
    this.editor = new ReaderEditor({
      bridge: this.bridge,
      root: this.renderRoot,
      get state() {
        return app.shellState;
      },
      get writable() {
        return app.hostCapabilities.canPersistPreviewEdits;
      },
      get slots() {
        return app.lastSlots;
      },
      notice: (text) => {
        this.transientStatus = text;
        this.syncStatus();
        void this.syncNativeMode();
      },
      render: async (state) => {
        if (this.destroyed) return;
        if (state.markdown !== this.shellState.markdown) this.docs.invalidateActive();
        this.shellState = state;
        void this.syncNativeMode();
        await this.render();
      },
      focus: () => this.maintainHotInteractionSurface(),
    });
    this.docs = new DocumentStore(
      {
        options,
        viewport: this.viewport,
        dirty: () => this.editing || this.localDirty,
        saving: () => this.saving,
        save: async () => {
          if (!this.hostCapabilities.canPersistPreviewEdits || !this.editing) return false;
          await this.editor.saveEdit();
          return !this.editing && !this.localDirty;
        },
        directions: (back, forward, busy) => this.chrome.setDirections(back, forward, busy),
        error: (message) => this.notice(message),
        source: () => this.shellState,
        openPeer: async (href) =>
          this.surfaceKind === "desktop" &&
          (await this.bridge.openNestedMarkdown(href, this.shellState.documentId ?? undefined)).ok,
        commit: async (state, rendered) => {
          this.editor.reset();
          this.transientStatus = null;
          document.body.classList.remove("is-editing");
          this.searchBar.close();
          this.historyPanel.setOpen(false);
          this.shellState = { ...state, backgroundMode: this.shellState.backgroundMode };
          this.setWritable(!!state.writable);
          this.readerState = { kind: "ready" };
          await this.render(rendered);
          await this.options.onDocumentCommit?.(state);
        },
      },
      this.renderRoot,
    );
    this.bindActions(initialSurface);
    this.installEventHandlers();
    this.syncPinButton();
    if (this.surfaceKind !== "desktop" && this.shellState.documentId) void this.openRoot(async () => this.shellState);
    else void this.render();
  }

  getBridge(): ShellBridge {
    return this.bridge;
  }

  getHistory(): HistoryController {
    return this.historyPanel.history;
  }

  toggleHistory(open?: boolean): void {
    const show = open ?? !this.historyPanel.isOpen();
    if (show) this.diagramManager.collapseExpandedCanvas();
    this.historyPanel.setOpen(show);
  }

  openSearch(query?: string): void {
    this.searchBar.setOpen(true, query);
  }

  closeSearch(): void {
    this.searchBar.close();
  }

  setReaderState(state: ReaderChromeState): void {
    this.readerState = state;
    this.syncQuietStateView();
  }

  isPinned(): boolean {
    return this.pinned;
  }

  get state(): Readonly<ShellState> {
    return this.shellState;
  }
  get navigation() {
    return this.docs.stack;
  }
  get dirty() {
    return this.editing || this.localDirty || this.saving;
  }
  openRoot(load: (signal: AbortSignal) => Promise<ShellState>) {
    return this.docs.move("root", load);
  }
  navigate(direction: "back" | "forward") {
    return this.docs.move(direction);
  }
  onMemoryPressure() {
    this.docs.onMemoryPressure();
    this.diagramManager.onMemoryPressure();
  }
  notice(message: string) {
    this.transientStatus = message;
    this.statusAction = null;
    this.syncStatus();
  }
  private notifyExportSaved(kind: "html" | "pdf" | "file", savedPath?: string, fileName?: string) {
    this.transientStatus = formatExportSavedNotice(kind, savedPath, fileName);
    this.statusAction =
      savedPath && isTauriRuntime()
        ? {
            label: revealActionLabelForPlatform(this.hostCapabilities.platformId),
            onClick: () => void this.bridge.revealInFileManager(savedPath),
          }
        : null;
    this.syncStatus();
  }
  setWritable(value: boolean) {
    this.shellState.writable = value;
    this.hostCapabilities.canPersistPreviewEdits = value;
    this.diagramManager.setReadOnly(!value);
    this.syncCapabilitySummary();
  }
  private currentSnapshot() {
    return Object.freeze({
      documentKey: this.shellState.documentId ?? "",
      revision: this.bridge.session?.revision ?? this.docs.epoch,
      displayName: this.shellState.documentTitle,
      markdown: this.shellState.markdown,
      polarity: this.currentPolarity(),
      fences: Object.freeze(
        this.lastSlots.map(({ index, lang, source }) => Object.freeze({ index, lang, source })),
      ),
    });
  }
  private bindActions(surface: DiagramSurfacePort | null) {
    const { saveCopy, services } = createReaderHostBindings({
      bridge: this.bridge,
      options: this.options,
      surfaceKind: this.surfaceKind,
      overlayHost: () => this.overlayHostNode,
      renderRoot: () => this.renderRoot,
      getState: () => this.shellState,
      resyncSession: async (fresh) => {
        this.bridge.configure(fresh, fresh.shellState.documentId);
        this.shellState = { ...this.shellState, revision: fresh.revision ?? this.shellState.revision };
      },
      notifySaved: (kind, savedPath, fileName) => this.notifyExportSaved(kind, savedPath, fileName),
      notice: (m) => this.notice(m),
    });
    this.chrome.bind(
      surface,
      this.options.bindReader,
      () => {
        if (this.dirty || this.docs.transitioning) throw Error("Finish editing first.");
        return this.currentSnapshot();
      },
      saveCopy,
      (m) => this.notice(m),
      (polarity) => this.applyBackgroundMode(polarity, true),
      services,
    );
  }
  async setPinned(pinned: boolean) {
    if (!this.pinToggleNode || this.chrome.pending) return;
    if (!this.bridge.session && this.options.onPinChange && !isTauriRuntime()) {
      this.pinned = pinned;
      this.syncPinButton();
      this.options.onPinChange(pinned);
      return;
    }
    this.chrome.pending = true;
    this.syncPinButton();
    try {
      let reply = await this.bridge.setPinned(pinned);
      if (this.destroyed) return;
      if (reply.ok === false && reply.code === "stale") {
        const fresh = await bootstrapShell();
        if (this.destroyed) return;
        if (
          fresh &&
          fresh.sessionId === this.bridge.session?.sessionId &&
          (fresh.seq ?? -1) >= (this.bridge.session?.seq ?? 0)
        ) {
          this.bridge.configure(fresh, fresh.shellState.documentId);
          this.shellState = { ...this.shellState, revision: fresh.revision ?? this.shellState.revision };
          reply = await this.bridge.setPinned(pinned);
          if (this.destroyed) return;
        }
      }
      if (reply.ok === true) {
        this.pinned = reply.value.pinned;
        this.shellState.pinned = this.pinned;
        this.options.onPinChange?.(this.pinned);
        if (this.pinned !== pinned) this.notice("The window manager declined the pin request.");
      } else {
        this.notice("The window manager could not confirm the pin request.");
        if (reply.code === "io" || reply.code === "invalid" || reply.code === "stale") {
          const fresh = await bootstrapShell();
          if (
            fresh &&
            fresh.sessionId === this.bridge.session?.sessionId &&
            (fresh.seq ?? -1) >= (this.bridge.session?.seq ?? 0)
          )
            await this.applyBootstrapPayload(fresh, false);
          else if (this.bridge.session && reply.code !== "stale") this.bridge.session.capabilities.canPin = false;
        }
      }
    } finally {
      this.chrome.pending = false;
      if (!this.destroyed) this.syncPinButton();
    }
  }
  setSurfacePort(surface: DiagramSurfacePort | null): void {
    this.bindActions(surface);
    this.diagramManager.setSurfacePort(surface);
    this.diagramManager.syncSlots(this.renderRoot, this.lastSlots, this.expandedOverlayNode);
  }

  async connect(): Promise<void> {
    if (this.bridge.client) await this.historyPanel.attach(this.bridge.client);
    if (this.surfaceKind === "web" || this.destroyed) return;
    await connectReader(this.bridge, {
      disposed: () => this.destroyed,
      own: (off) => {
        if (this.destroyed) off();
        else this.unlistenFns.push(off);
      },
      lost: () => this.setReaderState({ kind: "error", message: "Reader connection unavailable." }),
      bootstrap: (payload) => this.applyBootstrapPayload(payload, false),
      update: (delta) => this.applyShellState(delta, true),
      capabilities: (payload) => this.applyHostCapabilities(payload),
      close: (payload) => this.applyCloseRequest(payload),
      opened: async (opened) => {
        if (this.editing || this.saving) return;
        await this.openHistoryEntry(
          { ...opened, entryId: opened.documentId, missing: false, lastOpenedAt: opened.openedAt } as HistoryEntry,
          opened.documentId,
        );
      },
    });
  }

  destroy(): void {
    this.destroyed = true;
    this.docs.dispose();
    this.chrome.dispose();
    this.viewport.dispose();
    this.renderRoot.removeEventListener("dblclick", this.onDoubleClick);
    this.toolbarNode.removeEventListener("mousedown", this.onToolbarMouseDown);
    this.toolbarNode.removeEventListener("click", this.onToolbarClick);
    for (const unlisten of this.unlistenFns.splice(0)) {
      unlisten();
    }
    this.searchBar.dispose();
    this.historyPanel.dispose();
    this.diagramManager.dispose();
    this.bridge.dispose();
  }

  private currentPolarity(): Polarity {
    return this.shellState.backgroundMode === "black" ? "dark" : "light";
  }

  private template(): string {
    return renderShellTemplate(this.surfaceKind);
  }

  private captureDom(): void {
    this.shellNode = this.container.querySelector(".shell") as HTMLElement;
    this.toolbarNode = this.container.querySelector('[data-role="toolbar"]') as HTMLElement;
    this.renderStageHost = this.container.querySelector('[data-role="render-stage-host"]') as HTMLElement;
    this.readerStateNode = this.container.querySelector('[data-role="reader-state"]') as HTMLElement;
    this.renderRoot = this.container.querySelector('[data-role="render-root"]') as HTMLElement;
    this.overlayHostNode = this.container.querySelector('[data-role="reader-overlay-host"]') as HTMLElement;
    this.expandedOverlayNode = this.container.querySelector('[data-role="diagram-expanded-overlay"]') as HTMLElement;
    this.documentTitleNode = this.container.querySelector('[data-role="doc-title"]') as HTMLElement;
    this.widthLabelNode = this.container.querySelector('[data-role="width-label"]') as HTMLElement;
    this.statusBannerNode = this.container.querySelector('[data-role="status-banner"]') as HTMLElement;
    this.capabilitySummaryNode = this.container.querySelector('[data-role="capability-summary"]') as HTMLElement;
    this.pinToggleNode = this.container.querySelector('[data-action="pin-toggle"]') as HTMLButtonElement;

    this.searchBar = new DocumentSearchController({
      container: this.container,
      getRenderRoot: () => this.renderRoot,
      onClose: () => this.maintainHotInteractionSurface(),
    });
    this.historyPanel = new HistoryPanelController({
      container: this.container,
      client: this.bridge.client,
      sessionOnly: this.surfaceKind === "web",
      exists: this.options.exists,
      onOpenEntry: (entry, docId) => this.options.onHistory?.(docId) ?? this.openHistoryEntry(entry, docId),
      onClose: () => this.maintainHotInteractionSurface(),
    });
  }

  private installEventHandlers(): void {
    this.renderRoot.addEventListener("dblclick", this.onDoubleClick);
    this.toolbarNode.addEventListener("mousedown", this.onToolbarMouseDown);
    this.toolbarNode.addEventListener("click", this.onToolbarClick);
    const app = this;
    this.unlistenFns.push(
      installInput({
        shellNode: this.shellNode,
        desktop: this.surfaceKind === "desktop",
        chrome: this.chrome,
        historyPanel: this.historyPanel,
        searchBar: this.searchBar,
        diagramManager: this.diagramManager,
        get pinned() {
          return app.pinned || app.localDirty;
        },
        get editing() {
          return app.editing;
        },
        get saving() {
          return app.saving;
        },
        cancelEdit: () => this.editor.cancelEdit(),
        requestClose: (reason) => this.requestClose(reason),
        maintainHotInteractionSurface: () => this.maintainHotInteractionSurface(),
        scrollByDelta: (d) => this.scrollByDelta(d),
        handleWidthDelta: (d) => this.handleWidthDelta(d),
        handleBackgroundToggle: () => this.handleBackgroundToggle(),
      }),
    );
  }

  private syncPinButton(): void {
    if (!this.pinToggleNode) return;
    this.pinToggleNode.hidden = this.bridge.session ? !this.bridge.session.capabilities.canPin : isTauriRuntime();
    const widths = this.toolbarNode.querySelector<HTMLElement>("[data-group=width]");
    if (widths) widths.hidden = this.bridge.session?.capabilities.canResize === false;
    this.pinToggleNode.disabled =
      this.chrome.pending || !(this.bridge.session?.capabilities.canPin ?? !!this.options.onPinChange);
    this.pinToggleNode.setAttribute("aria-busy", String(this.chrome.pending));
    this.pinToggleNode.setAttribute("aria-pressed", String(this.pinned));
    const pinLabel = this.pinned ? "Unpin preview window" : "Pin preview window";
    this.pinToggleNode.setAttribute("aria-label", pinLabel);
    this.pinToggleNode.title = pinLabel;
    this.pinToggleNode.classList.toggle("is-pinned", this.pinned);
    this.shellNode.dataset.pinned = String(this.pinned);
  }

  private async openHistoryEntry(entry: HistoryEntry, docId: string) {
    if (this.editing || this.saving) return;
    const missing = () =>
      this.setReaderState({
        kind: "missing",
        displayName: entry.displayName,
        redactedPath: entry.redactedPath,
        entryId: entry.entryId,
      });
    if (entry.missing || !this.bridge.hasEndpoint) return missing();
    this.setReaderState({ kind: "loading", title: entry.displayName });
    const token = ++this.openGeneration;
    const loaded = await this.bridge.loadDocument(docId).catch(() => null);
    if (this.destroyed || token !== this.openGeneration) return;
    if (!loaded) return missing();
    this.readerState = { kind: "ready" };
    this.syncQuietStateView();
    await this.applyShellState(
      {
        ...this.shellState,
        documentId: docId,
        documentTitle: entry.displayName,
        sourceDocumentPath: entry.redactedPath,
        markdown: loaded.text,
        fingerprint: loaded.fingerprint,
      },
      false,
    );
  }

  private syncQuietStateView(): void {
    const isEmpty = this.readerState.kind === "ready" && this.shellState.markdown.trim().length === 0;
    const effectiveState: ReaderChromeState = isEmpty ? { kind: "empty" } : this.readerState;
    renderQuietReaderState(this.readerStateNode, effectiveState, {
      onRemoveMissing: (entryId) => {
        void this.historyPanel.history.removeEntry(entryId).then(() => {
          this.readerState = { kind: "ready" };
          this.syncQuietStateView();
        });
      },
      onDismiss: () => {
        this.readerState = { kind: "ready" };
        this.syncQuietStateView();
      },
    });
    const showDocument = effectiveState.kind === "ready";
    this.renderRoot.hidden = !showDocument;
  }

  private async applyBootstrapPayload(bootstrapPayload: BootstrapPayload, pulseWidth: boolean): Promise<void> {
    if (this.destroyed) return;
    this.bridge.configure(bootstrapPayload, bootstrapPayload.shellState.documentId);
    this.applyHostCapabilities(bootstrapPayload.hostCapabilities);
    this.syncPinButton();
    await this.applyShellState(
      { ...bootstrapPayload.shellState, revision: bootstrapPayload.revision ?? bootstrapPayload.shellState.revision },
      pulseWidth,
    );
  }

  private applyHostCapabilities(nextCapabilities: HostCapabilities): void {
    this.hostCapabilities = { ...nextCapabilities };
    this.diagramManager.setReadOnly(!nextCapabilities.canPersistPreviewEdits);
    this.syncCapabilitySummary();
    this.syncStatus();
  }

  private applyCloseRequest(payload: CloseRequest): void {
    this.transientStatus = `Preview close requested: ${payload.reason}.`;
    this.syncStatus();
  }

  private async applyShellState(nextState: Partial<ShellState>, pulseWidth: boolean): Promise<void> {
    const prev = this.shellState;
    const next = { ...prev, ...nextState };
    if (!next.widthTiers?.length) next.widthTiers = WIDTH_TIERS;
    const changed =
      next.documentId !== prev.documentId ||
      next.markdown !== prev.markdown ||
      next.contentBaseUrl !== prev.contentBaseUrl;
    if (changed && (this.editing || this.saving)) {
      this.notice("Finish editing before opening another document.");
      return;
    }
    this.shellState = next;
    if (nextState.backgroundMode) this.nativeMode = nextState.backgroundMode;
    if (nextState.pinned !== undefined) {
      this.pinned = nextState.pinned;
      this.syncPinButton();
    }
    if (changed) {
      this.readerState = { kind: "ready" };
      await this.render();
      return;
    }
    if (next.documentTitle !== prev.documentTitle) this.documentTitleNode.textContent = next.documentTitle;
    if (next.selectedWidthTierIndex !== prev.selectedWidthTierIndex || next.widthTiers !== prev.widthTiers) {
      this.syncWidthChrome();
      if (pulseWidth) this.pulseWidthTransition();
    }
    if (next.backgroundMode !== prev.backgroundMode) this.applyBackgroundMode();
  }

  private async render(prepared?: RenderMarkdownResult) {
    const state = this.shellState;
    this.documentTitleNode.textContent = state.documentTitle;
    this.syncCapabilitySummary();
    this.syncWidthChrome();
    this.applyBackgroundMode();
    this.syncStatus();
    this.syncQuietStateView();
    const epoch = ++this.docs.epoch;
    if (!prepared) await prepareReader(state.markdown);
    if (this.docs.epoch !== epoch) return;
    const staged = createOffscreenRenderStage(
      this.container,
      this.renderRoot,
      this.shellNode,
      this.renderStageHost,
      epoch,
    );
    try {
      const rendered =
        prepared ?? renderMarkdown(state.markdown, { interactive: true, baseHref: state.contentBaseUrl });
      staged.innerHTML = rendered.html;
      if (this.docs.epoch !== epoch) return;
      this.docs.rendered = rendered;
      this.lastSlots = rendered.diagramSlots;
      this.renderRoot.replaceChildren(...Array.from(staged.childNodes));
      this.diagramManager.setReadOnly(!this.hostCapabilities.canPersistPreviewEdits);
      this.diagramManager.syncSlots(this.renderRoot, this.lastSlots, this.expandedOverlayNode);
      this.searchBar.refresh();
      this.chrome.notifyRendered(this.currentSnapshot());
      void highlightCode(this.renderRoot, () => this.docs.epoch === epoch && !this.searchBar.isOpen());
    } finally {
      clearOffscreenRenderStages(this.renderStageHost);
    }
  }

  private syncCapabilitySummary(): void {
    syncCapabilitySummaryDom(this.capabilitySummaryNode, this.hostCapabilities);
  }

  private syncWidthChrome(): void {
    syncWidthChromeDom(this.shellState, this.shellNode, this.widthLabelNode);
  }

  private applyBackgroundMode(polarity = this.currentPolarity(), fromSurface = false): void {
    this.appearance.update(polarity, (next) => {
      if (this.currentPolarity() !== next)
        this.shellState = { ...this.shellState, backgroundMode: next === "dark" ? "black" : "white" };
      this.chrome.setPolarity(next);
      if (!fromSurface) this.diagramManager.setPolarity(next);
      this.options.onTheme?.(this.shellState.backgroundMode);
      void this.syncNativeMode();
    });
  }

  // The native command toggles, so compare each acknowledgement with the latest intent.
  // While editing the host refuses layout commands. Editor completion retries the final mode.
  private async syncNativeMode() {
    if (this.syncingMode || this.destroyed || (!this.bridge.session && !isTauriRuntime())) return;
    this.syncingMode = true;
    try {
      while (!this.editing && !this.saving && this.nativeMode !== this.shellState.backgroundMode) {
        const session = this.bridge.session;
        const reply = await this.bridge.toggleBackgroundMode().catch(() => null);
        if (this.destroyed || session !== this.bridge.session) return;
        if (!reply?.backgroundMode || reply.backgroundMode === this.nativeMode) {
          if (!this.editing && !this.saving) this.notice("The window could not confirm the reading mode.");
          return;
        }
        this.nativeMode = reply.backgroundMode;
      }
    } finally {
      this.syncingMode = false;
    }
  }

  private syncStatus(): void {
    syncStatusBannerDom(this.statusBannerNode, {
      transientStatus: this.transientStatus,
      statusAction: this.statusAction,
      onDismiss: this.transientStatus
        ? () => {
            this.transientStatus = null;
            this.statusAction = null;
            this.syncStatus();
          }
        : undefined,
      saving: this.saving,
      editing: this.editing,
      canPersistPreviewEdits: this.hostCapabilities.canPersistPreviewEdits,
      sourceDocumentPath: this.shellState.sourceDocumentPath,
    });
  }

  private pulseWidthTransition(): void {
    pulseWidthTransitionDom(this.shellNode);
  }

  private maintainHotInteractionSurface(): void {
    if (this.editing || this.saving) {
      return;
    }
    const activeElement = document.activeElement;
    if (
      activeElement instanceof Element &&
      activeElement.closest(".inline-editor, .reader-search-bar, .history-panel, [data-action=diagram-expand]")
    ) {
      return;
    }
    this.shellNode.focus({ preventScroll: true });
  }

  private async requestClose(reason: CloseReason): Promise<void> {
    this.options.onCloseRequested?.(reason);
    await this.bridge.requestPreviewClose(reason);
  }

  private async handleWidthDelta(delta: number): Promise<void> {
    if (this.editing || this.saving) {
      return;
    }
    const remoteState = await this.bridge.adjustWidthTier(delta);
    if (this.destroyed) return;
    if (remoteState) {
      // A resize may have sampled the old mode before a later drawer or toolbar change.
      const { backgroundMode: _sample, ...layout } = remoteState;
      await this.applyShellState(layout, true);
      return;
    }
    if (this.bridge.session || isTauriRuntime()) return;
    const nextIndex = Math.max(
      0,
      Math.min(this.shellState.selectedWidthTierIndex + delta, this.shellState.widthTiers.length - 1),
    );
    this.shellState = {
      ...this.shellState,
      selectedWidthTierIndex: nextIndex,
    };
    this.syncWidthChrome();
    this.pulseWidthTransition();
  }

  private handleBackgroundToggle(): void {
    this.applyBackgroundMode(this.currentPolarity() === "dark" ? "light" : "dark");
  }

  private scrollByDelta(delta: number): void {
    const current = window.scrollY || document.documentElement.scrollTop || 0;
    const maxScroll = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
    window.scrollTo({
      top: Math.min(maxScroll, Math.max(0, current + delta)),
      behavior: "auto",
    });
  }
}

export function mountPreviewShell(
  container: HTMLElement,
  bootstrapPayload: BootstrapPayload = demoBootstrapPayload,
  options: ShellMountOptions = {},
): PreviewShellApp {
  return new PreviewShellApp(container, bootstrapPayload, options);
}
