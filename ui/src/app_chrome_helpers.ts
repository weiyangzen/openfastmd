import { WIDTH_TIERS } from "./constants";
import { renderHistoryPanelMarkup } from "./history";
import { renderReaderToolbarMarkup } from "./reader-chrome";
import type { HostCapabilities, ShellState } from "./types";

export const EDIT_LOCK_MESSAGE = "Edit mode is locked until you save or cancel.";
export const UNATTACHED_SAVE_MESSAGE = "Edits stay in memory until the preview is attached to a local Markdown file.";
export const READ_ONLY_SAVE_MESSAGE =
  "The attached Markdown file is not writable, so this preview cannot save edits back to disk.";
export const CONFLICT_SAVE_MESSAGE = "The file changed on disk after it was opened. Your draft was kept in memory.";

export function renderShellTemplate(surface: "desktop" | "mobile" | "web" = "desktop"): string {
  return `
      <div class="shell" data-host-surface="${surface}" tabindex="-1">
        ${renderReaderToolbarMarkup(surface)}
        <div role="status" class="status-banner" data-role="status-banner" hidden></div>
        <div class="render-stage-host" data-role="render-stage-host" aria-hidden="true"></div>
        <div class="shell-main-layout">
          <div class="shell-workspace">
            <div class="reader-state-panel" data-role="reader-state" hidden></div>
            <main class="render-root" data-role="render-root"></main>
            <div class="reader-overlay-host" data-role="reader-overlay-host"></div>
            <section class="diagram-expanded-overlay" data-role="diagram-expanded-overlay" hidden></section>
          </div>
          ${renderHistoryPanelMarkup()}
        </div>
      </div>
    `;
}

export function createOffscreenRenderStage(
  container: HTMLElement,
  renderRoot: HTMLElement,
  shellNode: HTMLElement,
  renderStageHost: HTMLElement,
  renderGeneration: number,
): HTMLElement {
  const stage = container.ownerDocument.createElement("div");
  stage.className = "render-root render-stage-root";
  stage.setAttribute("aria-hidden", "true");
  stage.dataset.renderGeneration = String(renderGeneration);
  const visibleWidth = Number(shellNode.dataset.readerWidth) || Number(shellNode.dataset.widthTierPx) || 560;
  stage.style.width = `${Math.ceil(visibleWidth)}px`;
  renderStageHost.appendChild(stage);
  return stage;
}

export function clearOffscreenRenderStages(renderStageHost: HTMLElement, activeStage?: HTMLElement): void {
  for (const child of Array.from(renderStageHost.children)) {
    if (child !== activeStage) {
      child.remove();
    }
  }
}

export function syncCapabilitySummaryDom(node: HTMLElement, capabilities: HostCapabilities): void {
  node.hidden = capabilities.canPersistPreviewEdits;
  node.textContent = node.hidden ? "" : "Read-only";
  node.title = node.hidden ? "" : "Changes cannot be saved to this file.";
}

export function syncWidthChromeDom(shellState: ShellState, shellNode: HTMLElement, widthLabelNode: HTMLElement): void {
  if (!widthLabelNode) return;
  const clampedIndex = Math.max(0, Math.min(shellState.selectedWidthTierIndex, shellState.widthTiers.length - 1));
  shellState.selectedWidthTierIndex = clampedIndex;
  const width = shellState.widthTiers[clampedIndex] || WIDTH_TIERS[0];
  widthLabelNode.textContent = `${clampedIndex + 1}/${shellState.widthTiers.length}`;
  widthLabelNode.title = `${clampedIndex + 1}/${shellState.widthTiers.length} · ${width}px`;
  widthLabelNode.setAttribute(
    "aria-label",
    `Width tier ${clampedIndex + 1} of ${shellState.widthTiers.length}, target width ${width}px`,
  );
  shellNode.dataset.widthTierPx = String(width);
  shellNode.style.setProperty("--preview-width", `${width}px`);
}

export function syncStatusBannerDom(
  node: HTMLElement,
  params: {
    transientStatus: string | null;
    saving: boolean;
    editing: boolean;
    canPersistPreviewEdits: boolean;
    sourceDocumentPath: string | null | undefined;
  },
): void {
  let message = params.transientStatus;
  if (!message && params.saving) {
    message = "Saving Markdown block back through the preview shell…";
  }
  if (!message && params.editing) {
    message = EDIT_LOCK_MESSAGE;
  }
  if (!message && params.editing && !params.canPersistPreviewEdits) {
    message = params.sourceDocumentPath ? READ_ONLY_SAVE_MESSAGE : UNATTACHED_SAVE_MESSAGE;
  }
  if (!message) {
    node.hidden = true;
    node.textContent = "";
    return;
  }
  node.hidden = false;
  node.textContent = message;
}

export function pulseWidthTransitionDom(shellNode: HTMLElement): void {
  shellNode.classList.remove("is-width-transition");
  requestAnimationFrame(() => {
    shellNode.classList.add("is-width-transition");
    window.setTimeout(() => {
      shellNode.classList.remove("is-width-transition");
    }, 380);
  });
}
