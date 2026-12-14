import { applySearchHighlights, clearSearchHighlights, formatSearchCount, setActiveSearchMatch } from "./search";

export type HostSurface = "desktop" | "mobile" | "web";
export function renderReaderToolbarMarkup(surface: HostSurface = "desktop"): string {
  const desktop = surface === "desktop";
  const action = (name: string, text: string, label: string, attrs = "") =>
    `<button type="button" class="chrome-action-btn" data-action="${name}" aria-label="${label}" title="${label}" ${attrs}>${text}</button>`;
  return `
    <header class="toolbar" data-role="toolbar">
      ${desktop ? "" : `<nav aria-label="Document navigation">${action("back", "←", "Back", "disabled")}${action("forward", "→", "Forward", "disabled")}</nav>`}
      <div class="toolbar-title">
        <strong data-role="doc-title"></strong>
        <span class="toolbar-caption" data-role="capability-summary" hidden></span>
      </div>
      <div class="toolbar-actions" aria-label="Preview controls">
        ${
          desktop
            ? `<span class="hint-chip" data-group="width">
          ${action("width-prev", "←", "Previous width tier")}
          <span id="width-label" class="hint-item hint-item-width" data-role="width-label">1/4</span>
          ${action("width-next", "→", "Next width tier")}
        </span>`
            : ""
        }
        ${action("theme-toggle", "Theme", "Toggle reading mode")}
        ${action("search-toggle", "Find", "Search in document", 'aria-expanded="false"')}
        ${action("history-toggle", "History", "Local history", 'aria-expanded="false"')}
        ${desktop ? action("pin-toggle", "Pin", "Pin preview window", 'aria-pressed="false" data-pin-control="true"') : ""}
        <details class="reader-more" hidden>
          <summary class="chrome-action-btn">More</summary>
          <div class="reader-actions"></div>
        </details>
      </div>
    </header>
    <section class="reader-search-bar" data-role="reader-search-bar" hidden>
      <input type="search" class="reader-search-input" data-role="doc-search-input" placeholder="Search in document…" aria-label="Search in document" />
      <span class="reader-search-count" data-role="doc-search-count" aria-live="polite">0 of 0</span>
      <button type="button" class="chrome-action-btn" data-action="search-prev" aria-label="Previous match" title="Previous match" disabled>↑</button>
      <button type="button" class="chrome-action-btn" data-action="search-next" aria-label="Next match" title="Next match" disabled>↓</button>
      <button type="button" class="chrome-action-btn" data-action="search-clear" aria-label="Close search" title="Close search">×</button>
    </section>
  `;
}

export interface SearchBarHost {
  container: HTMLElement;
  getRenderRoot: () => HTMLElement;
  onClose?: () => void;
}

/**
 * Compact collapsible in-document search bar controller with `1 of N` match navigation.
 */
export class DocumentSearchController {
  private readonly barNode: HTMLElement;
  private readonly toggleButton: HTMLButtonElement;
  private readonly inputNode: HTMLInputElement;
  private readonly countNode: HTMLElement;
  private readonly prevButton: HTMLButtonElement;
  private readonly nextButton: HTMLButtonElement;
  private readonly clearButton: HTMLButtonElement;
  private readonly getRenderRoot: () => HTMLElement;
  private readonly onClose?: () => void;

  private open = false;
  private matches: HTMLElement[] = [];
  private activeIndex = -1;

  private readonly onInput = () => {
    this.runSearch(0);
  };

  private readonly onInputKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Enter") {
      event.preventDefault();
      this.step(event.shiftKey ? -1 : 1);
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.close();
    }
  };

  private readonly onPrevClick = () => {
    this.step(-1);
  };

  private readonly onNextClick = () => {
    this.step(1);
  };

  private readonly onClearClick = () => {
    this.close();
  };

  constructor(host: SearchBarHost) {
    this.getRenderRoot = host.getRenderRoot;
    this.onClose = host.onClose;
    this.barNode = host.container.querySelector('[data-role="reader-search-bar"]') as HTMLElement;
    this.toggleButton = host.container.querySelector('[data-action="search-toggle"]') as HTMLButtonElement;
    this.inputNode = host.container.querySelector('[data-role="doc-search-input"]') as HTMLInputElement;
    this.countNode = host.container.querySelector('[data-role="doc-search-count"]') as HTMLElement;
    this.prevButton = host.container.querySelector('[data-action="search-prev"]') as HTMLButtonElement;
    this.nextButton = host.container.querySelector('[data-action="search-next"]') as HTMLButtonElement;
    this.clearButton = host.container.querySelector('[data-action="search-clear"]') as HTMLButtonElement;

    this.inputNode.addEventListener("input", this.onInput);
    this.inputNode.addEventListener("keydown", this.onInputKeyDown);
    this.prevButton.addEventListener("click", this.onPrevClick);
    this.nextButton.addEventListener("click", this.onNextClick);
    this.clearButton.addEventListener("click", this.onClearClick);
    this.syncControls();
  }

  isOpen(): boolean {
    return this.open;
  }

  containsTarget(target: EventTarget | null): boolean {
    return target instanceof Node && this.barNode.contains(target);
  }

  setOpen(nextOpen: boolean, query?: string): void {
    this.open = nextOpen;
    this.barNode.hidden = !this.open;
    this.toggleButton.setAttribute("aria-expanded", String(this.open));
    this.toggleButton.classList.toggle("is-active", this.open);
    if (this.open) {
      if (typeof query === "string") {
        this.inputNode.value = query;
      }
      if (this.inputNode.value) this.runSearch(0);
      this.inputNode.focus({ preventScroll: true });
      this.inputNode.select?.();
    } else {
      this.inputNode.value = "";
      this.clear();
    }
  }

  toggle(): void {
    this.setOpen(!this.open);
  }

  close(): void {
    if (!this.open) {
      return;
    }
    this.setOpen(false);
    this.onClose?.();
  }

  refresh(): void {
    if (!this.open) {
      return;
    }
    this.runSearch(Math.max(0, this.activeIndex));
  }

  clear(): void {
    if (this.matches.length) clearSearchHighlights(this.getRenderRoot());
    this.matches = [];
    this.activeIndex = -1;
    this.syncControls();
  }

  step(delta: number): void {
    if (this.matches.length === 0) {
      return;
    }
    const base = this.activeIndex < 0 ? 0 : this.activeIndex;
    this.activeIndex = setActiveSearchMatch(this.matches, base + delta);
    this.syncControls();
  }

  private runSearch(preferredIndex: number): void {
    const root = this.getRenderRoot();
    this.matches = applySearchHighlights(root, this.inputNode.value);
    this.activeIndex = this.matches.length > 0 ? setActiveSearchMatch(this.matches, preferredIndex) : -1;
    this.syncControls();
  }

  private syncControls(): void {
    const total = this.matches.length;
    this.countNode.textContent = formatSearchCount(this.activeIndex, total);
    this.prevButton.disabled = total === 0;
    this.nextButton.disabled = total === 0;
  }

  dispose(): void {
    this.inputNode.removeEventListener("input", this.onInput);
    this.inputNode.removeEventListener("keydown", this.onInputKeyDown);
    this.prevButton.removeEventListener("click", this.onPrevClick);
    this.nextButton.removeEventListener("click", this.onNextClick);
    this.clearButton.removeEventListener("click", this.onClearClick);
    this.clear();
  }
}
