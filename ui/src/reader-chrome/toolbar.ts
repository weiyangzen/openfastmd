import { applySearchHighlights, clearSearchHighlights, formatSearchCount, setActiveSearchMatch } from "./search";

export type HostSurface = "desktop" | "mobile" | "web";

function toolbarIcon(paths: string, extraClass = ""): string {
  const cls = extraClass ? `chrome-icon ${extraClass}` : "chrome-icon";
  return `<svg class="${cls}" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths}</svg>`;
}

const ICONS = {
  prev: toolbarIcon('<path d="M10 3.5L5.5 8 10 12.5"/>'),
  next: toolbarIcon('<path d="M6 3.5L10.5 8 6 12.5"/>'),
  moon: toolbarIcon('<path d="M13.2 9.8A5.4 5.4 0 0 1 6.2 2.8a5.6 5.6 0 1 0 7 7z"/>', "chrome-icon-moon"),
  sun: toolbarIcon(
    '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.8v1.6M8 12.6v1.6M1.8 8h1.6M12.6 8h1.6M3.6 3.6l1.1 1.1M11.3 11.3l1.1 1.1M12.4 3.6l-1.1 1.1M4.7 11.3l-1.1 1.1"/>',
    "chrome-icon-sun",
  ),
  search: toolbarIcon('<circle cx="7.2" cy="7.2" r="4.4"/><path d="M10.6 10.6L14 14"/>'),
  history: toolbarIcon('<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2.2 1.3"/>'),
  pin: toolbarIcon('<path d="M5.5 2.5h5l-.8 3.6 2 2v1.2H4.3V8.1l2-2-.8-3.6zM8 9.3V14"/>'),
  more: toolbarIcon(
    '<circle cx="3.5" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="8" cy="8" r="1.1" fill="currentColor" stroke="none"/><circle cx="12.5" cy="8" r="1.1" fill="currentColor" stroke="none"/>',
  ),
};

export function renderReaderToolbarMarkup(surface: HostSurface = "desktop"): string {
  const desktop = surface === "desktop";
  const action = (name: string, content: string, label: string, attrs = "", cls = "chrome-action-btn") =>
    `<button type="button" class="${cls}" data-action="${name}" aria-label="${label}" title="${label}" ${attrs}>${content}</button>`;
  const iconBtn = (name: string, icon: string, label: string, attrs = "") =>
    action(name, icon, label, attrs, "chrome-action-btn chrome-icon-btn");
  return `
    <header class="toolbar" data-role="toolbar">
      ${desktop ? "" : `<nav aria-label="Document navigation">${iconBtn("back", ICONS.prev, "Back", "disabled")}${iconBtn("forward", ICONS.next, "Forward", "disabled")}</nav>`}
      <div class="toolbar-title">
        <strong data-role="doc-title"></strong>
        <span class="toolbar-caption" data-role="capability-summary" hidden></span>
      </div>
      <div class="toolbar-actions" aria-label="Preview controls">
        ${
          desktop
            ? `<span class="hint-chip" data-group="width">
          ${iconBtn("width-prev", ICONS.prev, "Previous width tier")}
          <span id="width-label" class="hint-item hint-item-width" data-role="width-label">1/4</span>
          ${iconBtn("width-next", ICONS.next, "Next width tier")}
        </span>`
            : ""
        }
        ${iconBtn("theme-toggle", `${ICONS.moon}${ICONS.sun}`, "Toggle reading mode", 'aria-pressed="false"')}
        ${iconBtn("search-toggle", ICONS.search, "Search in document", 'aria-expanded="false"')}
        ${iconBtn("history-toggle", ICONS.history, "Local history", 'aria-expanded="false"')}
        ${desktop ? iconBtn("pin-toggle", ICONS.pin, "Pin preview window", 'aria-pressed="false" data-pin-control="true"') : ""}
        <details class="reader-more" hidden>
          <summary class="chrome-action-btn chrome-icon-btn" aria-label="More actions" title="More actions">${ICONS.more}</summary>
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
