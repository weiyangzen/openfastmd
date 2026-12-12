import type { DiagramSourcePatch, DiagramSurfacePort, DocumentEdit, Polarity } from "@fastmd/diagram-port";
import { applyDocumentEdit, diagramPatchToDocumentEdit } from "@fastmd/diagram-port/linkage";
import type { HistoryController, HistoryEntry } from "@fastmd/history";
import type { DiagramSlot } from "@fastmd/ui-host";
import {
  bootstrapShell,
  createShellBridge,
  listenToCloseRequests,
  listenToHostCapabilities,
  listenToShellState,
} from "./bridge";
import type { ShellBridge } from "./bridge";
import { WIDTH_TIERS } from "./constants";
import { DiagramSlotManager } from "./diagram_host";
import { demoBootstrapPayload } from "./fixtures";
import { HistoryPanelController } from "./history";
import {
  clearOffscreenRenderStages,
  CONFLICT_SAVE_MESSAGE,
  createOffscreenRenderStage,
  pulseWidthTransitionDom,
  READ_ONLY_SAVE_MESSAGE,
  renderShellTemplate,
  syncCapabilitySummaryDom,
  syncStatusBannerDom,
  syncWidthChromeDom,
} from "./app_chrome_helpers";
import { blockSource, renderMarkdownDocument } from "./markdown";
import {
  DocumentSearchController,
  mountInlineBlockEditor,
  renderQuietReaderState,
} from "./reader-chrome";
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


function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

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
  private expandedOverlayNode!: HTMLElement;
  private documentTitleNode!: HTMLElement;
  private widthLabelNode!: HTMLElement;
  private statusBannerNode!: HTMLElement;
  private capabilitySummaryNode!: HTMLElement;
  private pinToggleNode!: HTMLButtonElement;
  private searchBar!: DocumentSearchController;
  private historyPanel!: HistoryPanelController;

  private editing = false;
  private saving = false;
  private pinned = false;
  private currentEdit: { startLine: number; endLine: number } | null = null;
  private transientStatus: string | null = null;
  private activeScrollFrame = 0;
  private renderGeneration = 0;
  private lastSlots: DiagramSlot[] = [];
  private unlistenFns: Array<() => void> = [];
  private readonly handledKeyEvents = new WeakSet<KeyboardEvent>();

  private readonly onDoubleClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element) || this.editing || this.saving) {
      return;
    }
    if (target.closest(".diagram-card-bar, .diagram-expanded-overlay, button")) {
      return;
    }
    const blockNode = target.closest(".md-block");
    if (!(blockNode instanceof HTMLElement)) {
      return;
    }
    void this.enterEdit(blockNode);
  };

  private readonly onToolbarClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }
    const actionBtn = target.closest<HTMLElement>("[data-action]");
    if (!actionBtn) {
      return;
    }
    switch (actionBtn.dataset.action) {
      case "width-prev":
        void this.handleWidthDelta(-1);
        break;
      case "width-next":
        void this.handleWidthDelta(1);
        break;
      case "theme-toggle":
        void this.handleBackgroundToggle();
        break;
      case "search-toggle":
        this.searchBar.toggle();
        break;
      case "history-toggle":
        this.historyPanel.toggle();
        break;
      case "pin-toggle":
        this.setPinned(!this.pinned);
        break;
    }
  };

  private readonly onToolbarMouseDown = (event: MouseEvent) => {
    if (event.button !== 0 || !this.hostCapabilities.windowDragSupported) {
      return;
    }
    if (event.target instanceof Element && event.target.closest("[data-no-window-drag], [data-pin-control], button")) {
      return;
    }
    event.preventDefault();
    void this.bridge.startPreviewWindowDrag();
  };

  private readonly onKeyDown = (event: KeyboardEvent) => {
    if (this.handledKeyEvents.has(event)) {
      return;
    }
    this.handledKeyEvents.add(event);

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      if (!this.editing && !this.saving) {
        event.preventDefault();
        this.searchBar.setOpen(true);
      }
      return;
    }

    const editableTarget = isEditableEventTarget(event.target);

    if (event.key === "Escape") {
      if (this.editing) {
        if (!this.saving) {
          event.preventDefault();
          void this.cancelEdit();
        }
        return;
      }
      if (this.diagramManager.collapseExpandedCanvas()) {
        event.preventDefault();
        this.maintainHotInteractionSurface();
        return;
      }
      if (this.searchBar.isOpen() && this.searchBar.containsTarget(event.target)) {
        event.preventDefault();
        this.searchBar.close();
        return;
      }
      if (this.historyPanel.isOpen() && this.historyPanel.containsTarget(event.target)) {
        event.preventDefault();
        this.historyPanel.setOpen(false);
        this.maintainHotInteractionSurface();
        return;
      }
      event.preventDefault();
      void this.requestClose("escape");
      return;
    }

    if (this.editing || this.saving || editableTarget) {
      return;
    }

    if (event.key === "ArrowLeft") {
      event.preventDefault();
      void this.handleWidthDelta(-1);
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      void this.handleWidthDelta(1);
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      void this.handleBackgroundToggle();
      return;
    }

    if (event.key === "PageUp" || event.key === "PageDown") {
      event.preventDefault();
      return;
    }

    if (event.code === "Space") {
      if (event.target instanceof Element && event.target.closest('button, [role="button"], [data-pin-control]')) {
        return;
      }
      event.preventDefault();
      return;
    }

    if (event.key === "ArrowUp" && !this.diagramManager.isExpanded()) {
      event.preventDefault();
      this.scrollByDelta(-84);
      return;
    }

    if (event.key === "ArrowDown" && !this.diagramManager.isExpanded()) {
      event.preventDefault();
      this.scrollByDelta(84);
    }
  };

  private readonly onWheel = (event: WheelEvent) => {
    if (this.editing || this.saving || this.diagramManager.isExpanded()) {
      return;
    }
    if (event.target instanceof Element && event.target.closest(".inline-editor, .history-panel")) {
      return;
    }
    const delta = normalizeWheelScrollDelta(event.deltaY, event.deltaMode, window.innerHeight);
    if (Math.abs(delta) < 0.01) {
      return;
    }
    event.preventDefault();
    this.scrollByDelta(delta);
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
      widthTiers: Array.isArray(bootstrapPayload.shellState.widthTiers) &&
        bootstrapPayload.shellState.widthTiers.length > 0
        ? bootstrapPayload.shellState.widthTiers
        : WIDTH_TIERS,
    };
    this.hostCapabilities = { ...bootstrapPayload.hostCapabilities };
    this.pinned = Boolean(this.shellState.pinned);

    this.bridge = createShellBridge({
      endpoint: options.endpoint,
      client: options.client,
    });

    const initialSurface =
      options.surface ??
      (typeof window !== "undefined" ? window.__FASTMD_DIAGRAM_SURFACE__ ?? null : null);

    this.diagramManager = new DiagramSlotManager({
      surface: initialSurface,
      getPolarity: () => this.currentPolarity(),
      onEditSource: (slot) => void this.editDiagramSlot(slot),
      onPatch: (patch) => this.handleDiagramPatch(patch),
      onExpandedChange: (expanded) => {
        this.shellNode?.classList.toggle("has-expanded-diagram", expanded);
      },
    });

    this.container.innerHTML = this.template();
    this.captureDom();
    this.installEventHandlers();
    this.syncPinButton();
    void this.render(false);
  }

  getBridge(): ShellBridge {
    return this.bridge;
  }

  getHistory(): HistoryController {
    return this.historyPanel.history;
  }

  toggleHistory(open?: boolean): void {
    if (typeof open === "boolean") {
      this.historyPanel.setOpen(open);
    } else {
      this.historyPanel.toggle();
    }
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

  setPinned(pinned: boolean): void {
    this.pinned = pinned;
    this.shellState = { ...this.shellState, pinned };
    this.syncPinButton();
    this.options.onPinChange?.(pinned);
  }

  setSurfacePort(surface: DiagramSurfacePort | null): void {
    this.diagramManager.setSurfacePort(surface);
    this.diagramManager.syncSlots(this.renderRoot, this.lastSlots, this.expandedOverlayNode);
  }

  async connect(): Promise<void> {
    if (this.bridge.client) {
      await this.historyPanel.attach(this.bridge.client);
    }

    const bootstrapPayload = await bootstrapShell();
    if (bootstrapPayload) {
      await this.applyBootstrapPayload(bootstrapPayload, false);
    }

    this.unlistenFns.push(
      this.bridge.onDocumentOpened(async (opened) => {
        try {
          const loaded = await this.bridge.loadDocument(opened.documentId);
          if (!loaded) {
            this.setReaderState({
              kind: "missing",
              displayName: opened.displayName,
              redactedPath: opened.redactedPath,
            });
            return;
          }
          this.editing = false;
          this.saving = false;
          this.currentEdit = null;
          this.transientStatus = null;
          this.readerState = { kind: "ready" };
          document.body.classList.remove("is-editing");
          this.diagramManager.collapseExpandedCanvas();
          await this.applyShellState(
            {
              ...this.shellState,
              documentId: loaded.documentId ?? opened.documentId,
              documentTitle: opened.displayName,
              sourceDocumentPath: opened.redactedPath,
              markdown: loaded.text,
              fingerprint: loaded.fingerprint,
            },
            false,
          );
        } catch (error) {
          this.setReaderState({
            kind: "error",
            message: error instanceof Error ? error.message : "Unable to load opened document.",
          });
        }
      }),
    );

    this.unlistenFns.push(await listenToShellState((payload) => void this.applyShellState(payload, true)));
    this.unlistenFns.push(await listenToHostCapabilities((payload) => this.applyHostCapabilities(payload)));
    this.unlistenFns.push(await listenToCloseRequests((payload) => this.applyCloseRequest(payload)));
  }

  destroy(): void {
    this.renderRoot.removeEventListener("dblclick", this.onDoubleClick);
    this.toolbarNode.removeEventListener("mousedown", this.onToolbarMouseDown);
    this.toolbarNode.removeEventListener("click", this.onToolbarClick);
    window.removeEventListener("keydown", this.onKeyDown, { capture: true });
    window.removeEventListener("wheel", this.onWheel);

    for (const unlisten of this.unlistenFns.splice(0)) {
      unlisten();
    }
    this.searchBar.dispose();
    this.historyPanel.dispose();
    this.diagramManager.dispose();
    this.bridge.dispose();

    if (this.activeScrollFrame) {
      cancelAnimationFrame(this.activeScrollFrame);
      this.activeScrollFrame = 0;
    }
  }

  private currentPolarity(): Polarity {
    return this.shellState.backgroundMode === "black" ? "dark" : "light";
  }

  private template(): string {
    return renderShellTemplate();
  }

  private captureDom(): void {
    this.shellNode = this.container.querySelector(".shell") as HTMLElement;
    this.toolbarNode = this.container.querySelector('[data-role="toolbar"]') as HTMLElement;
    this.renderStageHost = this.container.querySelector('[data-role="render-stage-host"]') as HTMLElement;
    this.readerStateNode = this.container.querySelector('[data-role="reader-state"]') as HTMLElement;
    this.renderRoot = this.container.querySelector('[data-role="render-root"]') as HTMLElement;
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
      exists: this.options.exists,
      onOpenEntry: (entry, docId) => this.openHistoryEntry(entry, docId),
      onClose: () => this.maintainHotInteractionSurface(),
    });
  }

  private installEventHandlers(): void {
    this.renderRoot.addEventListener("dblclick", this.onDoubleClick);
    this.toolbarNode.addEventListener("mousedown", this.onToolbarMouseDown);
    this.toolbarNode.addEventListener("click", this.onToolbarClick);
    window.addEventListener("keydown", this.onKeyDown, { capture: true });
    window.addEventListener("wheel", this.onWheel, { passive: false });
  }

  private syncPinButton(): void {
    this.pinToggleNode.setAttribute("aria-pressed", String(this.pinned));
    this.pinToggleNode.classList.toggle("is-pinned", this.pinned);
    this.shellNode.dataset.pinned = String(this.pinned);
  }

  private async openHistoryEntry(entry: HistoryEntry, docId: string): Promise<void> {
    if (entry.missing || !this.bridge.hasEndpoint) {
      this.setReaderState({
        kind: "missing",
        displayName: entry.displayName,
        redactedPath: entry.redactedPath,
        entryId: entry.entryId,
      });
      return;
    }

    this.setReaderState({ kind: "loading", title: entry.displayName });
    try {
      const loaded = await this.bridge.loadDocument(docId);
      if (!loaded) {
        this.setReaderState({
          kind: "missing",
          displayName: entry.displayName,
          redactedPath: entry.redactedPath,
          entryId: entry.entryId,
        });
        await this.historyPanel.refresh();
        return;
      }
      this.editing = false;
      this.saving = false;
      this.currentEdit = null;
      this.transientStatus = null;
      this.readerState = { kind: "ready" };
      document.body.classList.remove("is-editing");
      this.diagramManager.collapseExpandedCanvas();
      await this.applyShellState(
        {
          ...this.shellState,
          documentId: loaded.documentId ?? docId,
          documentTitle: entry.displayName,
          sourceDocumentPath: entry.redactedPath,
          markdown: loaded.text,
          fingerprint: loaded.fingerprint,
        },
        false,
      );
    } catch {
      this.setReaderState({
        kind: "missing",
        displayName: entry.displayName,
        redactedPath: entry.redactedPath,
        entryId: entry.entryId,
      });
      await this.historyPanel.refresh();
    }
  }

  private syncQuietStateView(): void {
    const isEmpty =
      this.readerState.kind === "ready" && this.shellState.markdown.trim().length === 0;
    const effectiveState: ReaderChromeState = isEmpty ? { kind: "empty" } : this.readerState;
    renderQuietReaderState(this.readerStateNode, effectiveState, {
      onOpenHistory: () => this.historyPanel.setOpen(true),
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

  private async applyBootstrapPayload(
    bootstrapPayload: BootstrapPayload,
    pulseWidth: boolean,
  ): Promise<void> {
    this.hostCapabilities = { ...bootstrapPayload.hostCapabilities };
    await this.applyShellState(bootstrapPayload.shellState, pulseWidth);
  }

  private applyHostCapabilities(nextCapabilities: HostCapabilities): void {
    this.hostCapabilities = { ...nextCapabilities };
    this.syncCapabilitySummary();
    this.syncStatus();
  }

  private applyCloseRequest(payload: CloseRequest): void {
    this.transientStatus = `Preview close requested: ${payload.reason}.`;
    this.syncStatus();
  }

  private async applyShellState(nextState: ShellState, pulseWidth: boolean): Promise<void> {
    const previousWidthTier = this.shellState.selectedWidthTierIndex;
    this.shellState = {
      ...nextState,
      widthTiers: Array.isArray(nextState.widthTiers) && nextState.widthTiers.length > 0
        ? nextState.widthTiers
        : WIDTH_TIERS,
    };
    if (typeof nextState.pinned === "boolean") {
      this.pinned = nextState.pinned;
      this.syncPinButton();
    }
    this.readerState = { kind: "ready" };
    await this.render(pulseWidth && previousWidthTier !== this.shellState.selectedWidthTierIndex);
  }

  private async render(pulseWidth: boolean): Promise<void> {
    this.documentTitleNode.textContent = this.shellState.documentTitle;
    this.syncCapabilitySummary();
    this.syncWidthChrome();
    this.applyBackgroundMode();
    this.syncStatus();
    if (pulseWidth) {
      this.pulseWidthTransition();
    }

    this.syncQuietStateView();
    if (this.shellState.markdown.trim().length === 0) {
      this.lastSlots = [];
      this.renderRoot.replaceChildren();
      this.diagramManager.syncSlots(this.renderRoot, [], this.expandedOverlayNode);
      this.searchBar.refresh();
      return;
    }

    const renderGeneration = ++this.renderGeneration;
    const stagedRoot = this.createRenderStage(renderGeneration);
    this.renderRoot.setAttribute("aria-busy", "true");

    const slots = await renderMarkdownDocument(
      stagedRoot,
      this.shellState.markdown,
      this.shellState.backgroundMode,
      this.shellState.contentBaseUrl ?? null,
    );

    if (renderGeneration !== this.renderGeneration) {
      stagedRoot.remove();
      return;
    }

    this.lastSlots = slots;
    this.renderRoot.replaceChildren(...Array.from(stagedRoot.childNodes));
    this.clearRenderStages(stagedRoot);
    stagedRoot.remove();
    this.renderRoot.removeAttribute("aria-busy");
    this.diagramManager.syncSlots(this.renderRoot, slots, this.expandedOverlayNode);
    this.searchBar.refresh();
    this.maintainHotInteractionSurface();
  }

  private createRenderStage(renderGeneration: number): HTMLElement {
    return createOffscreenRenderStage(
      this.container,
      this.renderRoot,
      this.shellNode,
      this.renderStageHost,
      renderGeneration,
    );
  }

  private clearRenderStages(activeStage?: HTMLElement): void {
    clearOffscreenRenderStages(this.renderStageHost, activeStage);
  }

  private syncCapabilitySummary(): void {
    syncCapabilitySummaryDom(this.capabilitySummaryNode, this.hostCapabilities);
  }

  private syncWidthChrome(): void {
    syncWidthChromeDom(this.shellState, this.shellNode, this.widthLabelNode);
  }

  private applyBackgroundMode(): void {
    const isBlack = this.shellState.backgroundMode === "black";
    document.body.dataset.backgroundMode = isBlack ? "black" : "white";
    this.diagramManager.setPolarity(isBlack ? "dark" : "light");
  }

  private syncStatus(): void {
    syncStatusBannerDom(this.statusBannerNode, {
      transientStatus: this.transientStatus,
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
      activeElement.closest(".inline-editor, .reader-search-bar, .history-panel")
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
    if (remoteState) {
      await this.applyShellState(remoteState, true);
      return;
    }
    const nextIndex = Math.max(
      0,
      Math.min(
        this.shellState.selectedWidthTierIndex + delta,
        this.shellState.widthTiers.length - 1,
      ),
    );
    this.shellState = {
      ...this.shellState,
      selectedWidthTierIndex: nextIndex,
    };
    this.syncWidthChrome();
    this.pulseWidthTransition();
  }

  private async handleBackgroundToggle(): Promise<void> {
    if (this.editing || this.saving) {
      return;
    }
    const remoteState = await this.bridge.toggleBackgroundMode();
    if (remoteState) {
      await this.applyShellState(remoteState, false);
      return;
    }
    this.shellState = {
      ...this.shellState,
      backgroundMode: this.shellState.backgroundMode === "black" ? "white" : "black",
    };
    this.applyBackgroundMode();
  }

  private async editDiagramSlot(slot: DiagramSlot): Promise<void> {
    if (this.editing || this.saving) {
      return;
    }
    const blockNode = this.renderRoot
      .querySelector<HTMLElement>(`.diagram-slot[data-diagram-index="${slot.index}"]`)
      ?.closest<HTMLElement>(".md-block");
    if (blockNode) {
      await this.enterEdit(blockNode);
    }
  }

  private async handleDiagramPatch(patch: DiagramSourcePatch): Promise<void> {
    const edit = diagramPatchToDocumentEdit(this.shellState.markdown, patch);
    await this.persistDocumentEdit(edit);
  }

  private async persistDocumentEdit(edit: DocumentEdit): Promise<boolean> {
    const nextMarkdown = applyDocumentEdit(this.shellState.markdown, edit);
    const docId = this.shellState.documentId;
    const fingerprint = this.shellState.fingerprint;

    if (this.bridge.hasEndpoint && docId && fingerprint && this.hostCapabilities.canPersistPreviewEdits) {
      const result = await this.bridge.saveDocument(docId, fingerprint, edit);
      if (result) {
        if (result.status === "saved") {
          this.transientStatus = null;
          this.shellState = {
            ...this.shellState,
            markdown: nextMarkdown,
            fingerprint: result.fingerprint ?? fingerprint,
          };
          await this.render(false);
          return true;
        }
        this.transientStatus =
          result.status === "conflict"
            ? result.message || CONFLICT_SAVE_MESSAGE
            : result.message || READ_ONLY_SAVE_MESSAGE;
        this.syncStatus();
        return false;
      }
    }

    this.transientStatus = null;
    this.shellState = {
      ...this.shellState,
      markdown: nextMarkdown,
    };
    await this.render(false);
    return true;
  }

  private scrollByDelta(delta: number): void {
    if (this.activeScrollFrame) {
      cancelAnimationFrame(this.activeScrollFrame);
      this.activeScrollFrame = 0;
    }
    const current = window.scrollY || document.documentElement.scrollTop || 0;
    const maxScroll = Math.max(document.documentElement.scrollHeight - window.innerHeight, 0);
    window.scrollTo({
      top: Math.min(maxScroll, Math.max(0, current + delta)),
      behavior: "auto",
    });
  }

  private async enterEdit(blockNode: HTMLElement): Promise<void> {
    const startLine = Number.parseInt(blockNode.dataset.startLine || "", 10);
    const endLine = Number.parseInt(blockNode.dataset.endLine || "", 10);
    if (!Number.isFinite(startLine) || !Number.isFinite(endLine) || endLine <= startLine) {
      return;
    }

    this.editing = true;
    this.currentEdit = { startLine, endLine };
    this.transientStatus = null;
    document.body.classList.add("is-editing");
    blockNode.classList.add("is-editing");
    await this.bridge.setEditingState(true);
    this.syncStatus();

    const originalSource = blockSource(this.shellState.markdown, startLine, endLine);
    const blockHeight = Math.ceil(blockNode.getBoundingClientRect().height);

    mountInlineBlockEditor({
      blockNode,
      startLine,
      endLine,
      originalSource,
      blockHeight,
      onCancel: () => void this.cancelEdit(),
      onSave: () => void this.saveEdit(),
    });
  }

  private async cancelEdit(): Promise<void> {
    if (!this.editing || this.saving) {
      return;
    }
    this.editing = false;
    this.currentEdit = null;
    this.transientStatus = null;
    document.body.classList.remove("is-editing");
    await this.bridge.setEditingState(false);
    await this.render(false);
    this.maintainHotInteractionSurface();
  }

  private async saveEdit(): Promise<void> {
    if (!this.currentEdit || this.saving) {
      return;
    }
    const textarea = document.getElementById("inline-editor-textarea");
    if (!(textarea instanceof HTMLTextAreaElement)) {
      return;
    }

    const replacementLines = textarea.value.replaceAll("\r\n", "\n").split("\n");
    const edit: DocumentEdit = {
      startLine: this.currentEdit.startLine + 1,
      endLine: this.currentEdit.endLine + 1,
      lines: replacementLines,
    };

    this.saving = true;
    this.transientStatus = null;
    this.syncStatus();

    try {
      const ok = await this.persistDocumentEdit(edit);
      this.saving = false;
      if (!ok) {
        return;
      }
      this.editing = false;
      this.currentEdit = null;
      document.body.classList.remove("is-editing");
      await this.bridge.setEditingState(false);
      await this.render(false);
      this.maintainHotInteractionSurface();
    } catch (error) {
      this.saving = false;
      this.transientStatus =
        error instanceof Error ? error.message : "Save failed inside the preview shell.";
      this.syncStatus();
    }
  }
}

export function mountPreviewShell(
  container: HTMLElement,
  bootstrapPayload: BootstrapPayload = demoBootstrapPayload,
  options: ShellMountOptions = {},
): PreviewShellApp {
  return new PreviewShellApp(container, bootstrapPayload, options);
}
