import { createHistory } from "@fastmd/history";
import type {
  HistoryClientLike,
  HistoryController,
  HistoryEntry,
} from "@fastmd/history";

export function renderHistoryPanelMarkup(): string {
  return `
    <aside class="history-panel" data-role="history-panel" aria-label="Local document history" hidden>
      <div class="history-panel-header">
        <div class="history-panel-heading">
          <h2>History</h2>
          <span class="history-count" data-role="history-count">0</span>
        </div>
        <div class="history-panel-controls">
          <button type="button" class="chrome-action-btn" data-action="history-clear" aria-label="Clear local history">Clear</button>
          <button type="button" class="chrome-action-btn" data-action="history-close" aria-label="Close history">×</button>
        </div>
      </div>
      <div class="history-search-row">
        <input type="search" class="history-search-input" data-role="history-search-input" placeholder="Search history…" aria-label="Search local history" />
      </div>
      <ul class="history-list" data-role="history-list"></ul>
    </aside>
  `;
}

export interface HistoryPanelOptions {
  container: HTMLElement;
  sessionOnly?:boolean;
  client?: HistoryClientLike | null;
  exists?: (documentId: string) => boolean | Promise<boolean>;
  onOpenEntry?: (entry: HistoryEntry, documentId: string) => void | Promise<void>;
  onClose?: () => void;
}

/**
 * Collapsible ZenLayout Phase 2 history panel backed by `@fastmd/history`.
 * Always collapsed by default; writes exclusively on `documentOpened`.
 */
export class HistoryPanelController {
  readonly history: HistoryController;
  private readonly panelNode: HTMLElement;
  private readonly toggleButton: HTMLButtonElement;
  private readonly countNode: HTMLElement;
  private readonly searchInput: HTMLInputElement;
  private readonly listNode: HTMLElement;
  private readonly clearButton: HTMLButtonElement;
  private readonly closeButton: HTMLButtonElement;
  private readonly onOpenEntry?: (entry: HistoryEntry, documentId: string) => void | Promise<void>;
  private readonly onClose?: () => void;

  private readonly unlistenHistory: () => void;
  private renderSeq = 0;

  private readonly onSearchInput = () => {
    void this.refresh();
  };

  private readonly onClearClick = () => {
    void this.clear();
  };

  private readonly onCloseClick = () => {
    this.setOpen(false);
    this.onClose?.();
  };

  private readonly onPanelKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.setOpen(false);
      this.onClose?.();
      return;
    }

    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") {
      return;
    }

    const buttons = Array.from(
      this.listNode.querySelectorAll<HTMLButtonElement>('[data-action="history-open"]'),
    );
    if (buttons.length === 0) {
      return;
    }
    const doc = this.panelNode.ownerDocument;
    const currentIndex = buttons.indexOf(doc.activeElement as HTMLButtonElement);
    event.preventDefault();
    if (currentIndex < 0) {
      buttons[event.key === "ArrowDown" ? 0 : buttons.length - 1]?.focus();
      return;
    }
    const delta = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex = (currentIndex + delta + buttons.length) % buttons.length;
    buttons[nextIndex]?.focus();
  };

  constructor(options: HistoryPanelOptions) {
    this.onOpenEntry = options.onOpenEntry;
    this.onClose = options.onClose;

    this.history = createHistory({
      client: options.client ?? null,
      sessionOnly:options.sessionOnly,
      exists: options.exists,
    });

    this.panelNode = options.container.querySelector('[data-role="history-panel"]') as HTMLElement;
    this.toggleButton = options.container.querySelector('[data-action="history-toggle"]') as HTMLButtonElement;
    this.countNode = options.container.querySelector('[data-role="history-count"]') as HTMLElement;
    this.searchInput = options.container.querySelector('[data-role="history-search-input"]') as HTMLInputElement;
    this.listNode = options.container.querySelector('[data-role="history-list"]') as HTMLElement;
    this.clearButton = options.container.querySelector('[data-action="history-clear"]') as HTMLButtonElement;
    this.closeButton = options.container.querySelector('[data-action="history-close"]') as HTMLButtonElement;

    this.searchInput.addEventListener("input", this.onSearchInput);
    this.clearButton.addEventListener("click", this.onClearClick);
    this.closeButton.addEventListener("click", this.onCloseClick);
    this.panelNode.addEventListener("keydown", this.onPanelKeyDown);

    this.unlistenHistory = this.history.onChange(() => {
      void this.refresh();
    });

    this.syncOpenState();
    void this.refresh();
  }

  isOpen(): boolean {
    return !this.history.panel.collapsed;
  }

  containsTarget(target: EventTarget | null): boolean {
    return target instanceof Node && this.panelNode.contains(target);
  }

  async attach(endpoint: HistoryClientLike): Promise<void> {
    await this.history.attach(endpoint);
    await this.refresh();
  }

  setOpen(open: boolean): void {
    this.history.setCollapsed(!open);
    this.syncOpenState();
    if (open) {
      void this.refresh();
      this.searchInput.focus();
    }
  }

  toggle(): void {
    this.setOpen(this.history.panel.collapsed);
  }

  async clear(): Promise<void> {
    this.searchInput.value = "";
    await this.history.clear();
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const seq = ++this.renderSeq;
    const entries = await this.history.entries();
    const query = this.searchInput.value.trim();

    let visible = entries;
    if (query.length > 0) {
      const hits = await this.history.search(query, 20);
      const byId = new Map(entries.map((entry) => [entry.entryId, entry]));
      visible = hits
        .map((hit) => byId.get(hit.id))
        .filter((entry): entry is HistoryEntry => Boolean(entry));
    }

    if (seq !== this.renderSeq) {
      return;
    }

    this.countNode.textContent = String(entries.length);
    this.clearButton.disabled = entries.length === 0;
    this.renderList(visible, query.length > 0);
  }

  private syncOpenState(): void {
    const open = !this.history.panel.collapsed;
    this.panelNode.hidden = !open;
    this.toggleButton.setAttribute("aria-expanded", String(open));
    this.toggleButton.classList.toggle("is-active", open);
    this.panelNode.closest(".shell")?.classList.toggle("has-history-open", open);
  }

  private renderList(entries: readonly HistoryEntry[], isFiltered: boolean): void {
    const doc = this.listNode.ownerDocument;
    this.listNode.replaceChildren();

    if (entries.length === 0) {
      const emptyItem = doc.createElement("li");
      emptyItem.className = "history-empty";
      emptyItem.dataset.role = "history-empty";
      emptyItem.textContent = isFiltered ? "No matching history." : "No recent documents.";
      this.listNode.appendChild(emptyItem);
      return;
    }

    for (const entry of entries) {
      const li = doc.createElement("li");
      li.className = "history-item";
      li.dataset.missing = String(entry.missing);

      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "history-entry-btn";
      btn.dataset.action = "history-open";
      btn.dataset.entryId = entry.entryId;
      btn.setAttribute(
        "aria-label",
        entry.missing ? `${entry.displayName} (missing)` : entry.displayName,
      );

      const headerRow = doc.createElement("span");
      headerRow.className = "history-entry-head";

      const title = doc.createElement("span");
      title.className = "history-entry-title";
      title.textContent = entry.displayName;
      headerRow.appendChild(title);

      if (entry.missing) {
        const badge = doc.createElement("span");
        badge.className = "history-missing-badge";
        badge.dataset.role = "history-missing-badge";
        badge.textContent = "Missing";
        headerRow.appendChild(badge);
      }

      btn.appendChild(headerRow);

      if (entry.redactedPath && entry.redactedPath !== entry.displayName) {
        const pathEl = doc.createElement("span");
        pathEl.className = "history-entry-path";
        pathEl.textContent = entry.redactedPath;
        btn.appendChild(pathEl);
      }

      btn.addEventListener("click", () => {
        const docId = this.history.getDocumentId(entry.entryId) ?? entry.entryId;
        void this.onOpenEntry?.(entry, docId);
      });

      li.appendChild(btn);
      this.listNode.appendChild(li);
    }
  }

  dispose(): void {
    this.unlistenHistory();
    this.searchInput.removeEventListener("input", this.onSearchInput);
    this.clearButton.removeEventListener("click", this.onClearClick);
    this.closeButton.removeEventListener("click", this.onCloseClick);
    this.panelNode.removeEventListener("keydown", this.onPanelKeyDown);
    this.history.dispose();
  }
}
