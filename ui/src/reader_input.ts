import type { DiagramSlotManager } from "./diagram_host";
import type { ChromeStore } from "./reader_chrome";
import type { DocumentSearchController } from "./reader-chrome";
import type { HistoryPanelController } from "./history";
import { normalizeWheelScrollDelta } from "./scroll";
function isEditableEventTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  if (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  ) {
    return true;
  }
  return Boolean(target.closest('[contenteditable="true"], [contenteditable=""]'));
}

export function installInput(host: {
  shellNode: HTMLElement;
  desktop: boolean;
  editing: boolean;
  saving: boolean;
  pinned: boolean;
  searchBar: DocumentSearchController;
  historyPanel: HistoryPanelController;
  diagramManager: DiagramSlotManager;
  chrome: ChromeStore;
  requestClose(reason: string): void;
  cancelEdit(): void;
  maintainHotInteractionSurface(): void;
  handleWidthDelta(delta: number): void;
  handleBackgroundToggle(): void;
  scrollByDelta(delta: number): void;
}) {
  const onKeyDown = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.isComposing ||
      host.shellNode.querySelector("dialog[data-dirty-prompt][open]")
    ) {
      return;
    }
    if (event.target instanceof Element && !host.shellNode.contains(event.target) && event.target !== document.body)
      return;

    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "f") {
      if (!host.editing && !host.saving) {
        event.preventDefault();
        host.searchBar.setOpen(true);
      }
      return;
    }

    const editableTarget = isEditableEventTarget(event.target);

    if (event.key === "Escape") {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (host.chrome.closeOverlay()) {
        event.preventDefault();
        return;
      }
      if (host.editing) {
        if (!host.saving) {
          event.preventDefault();
          void host.cancelEdit();
        }
        return;
      }
      if (host.diagramManager.collapseExpandedCanvas()) {
        event.preventDefault();
        host.maintainHotInteractionSurface();
        return;
      }
      if (host.searchBar.isOpen()) {
        event.preventDefault();
        host.searchBar.close();
        return;
      }
      if (host.historyPanel.isOpen()) {
        event.preventDefault();
        host.historyPanel.setOpen(false);
        host.maintainHotInteractionSurface();
        return;
      }
      event.preventDefault();
      if (host.desktop) void host.requestClose("escape");
      return;
    }

    if (
      !host.desktop ||
      host.editing ||
      host.saving ||
      editableTarget ||
      host.diagramManager.isExpanded() ||
      event.ctrlKey ||
      event.altKey ||
      event.metaKey ||
      event.shiftKey ||
      (event.target instanceof Element &&
        event.target.closest("button,a,nav,summary,dialog,.history-panel,.diagram-card,[role=button]"))
    ) {
      return;
    }

    if (event.code === "Space" && !event.repeat && !host.pinned && !host.chrome.pending) {
      event.preventDefault();
      host.requestClose("space");
      return;
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      void host.handleWidthDelta(-1);
      return;
    }

    if (event.key === "ArrowRight") {
      event.preventDefault();
      void host.handleWidthDelta(1);
      return;
    }

    if (event.key === "Tab") {
      event.preventDefault();
      void host.handleBackgroundToggle();
      return;
    }

    if (event.key === "ArrowUp" && !host.diagramManager.isExpanded()) {
      event.preventDefault();
      host.scrollByDelta(-84);
      return;
    }

    if (event.key === "ArrowDown" && !host.diagramManager.isExpanded()) {
      event.preventDefault();
      host.scrollByDelta(84);
    }
  };

  const onWheel = (event: WheelEvent) => {
    if (!host.desktop || event.ctrlKey || host.editing || host.saving || host.diagramManager.isExpanded()) {
      return;
    }
    if (
      event.target instanceof Element &&
      event.target.closest(".inline-editor, .history-panel, .reader-actions, dialog")
    ) {
      return;
    }
    const delta = normalizeWheelScrollDelta(event.deltaY, event.deltaMode, window.innerHeight);
    if (Math.abs(delta) < 0.01) {
      return;
    }
    event.preventDefault();
    host.scrollByDelta(delta);
  };

  window.addEventListener("keydown", onKeyDown, { capture: true });
  window.addEventListener("wheel", onWheel, { passive: false });
  return () => {
    window.removeEventListener("keydown", onKeyDown, { capture: true });
    window.removeEventListener("wheel", onWheel);
  };
}
