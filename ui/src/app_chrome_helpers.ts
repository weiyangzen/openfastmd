import { WIDTH_TIERS } from "./constants";
import { renderHistoryPanelMarkup } from "./history";
import { renderReaderToolbarMarkup } from "./reader-chrome";
import type { ChromeBindServices } from "./reader_chrome";
import { bootstrapShell, isTauriRuntime, type ShellBridge } from "./bridge";
import type { ActionResult, ReaderHost } from "@fastmd/diagram-port";
import type { BootstrapPayload, HostCapabilities, ShellMountOptions, ShellState } from "./types";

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

export interface StatusBannerAction {
  label: string;
  onClick: () => void;
}

export function formatExportSavedNotice(kind: "html" | "pdf" | "file", savedPath?: string, fileName?: string): string {
  const label = kind === "html" ? "Exported HTML" : kind === "pdf" ? "Exported PDF" : "Saved copy";
  if (savedPath && savedPath.trim().length > 0) {
    return `${label} → ${savedPath}`;
  }
  if (fileName && fileName.trim().length > 0) {
    return `${label} → ${fileName}`;
  }
  return `${label}.`;
}

export function revealActionLabelForPlatform(platformId?: string): string {
  if (platformId === "macos") return "Show in Finder";
  if (platformId === "windows") return "Show in Explorer";
  return "Show in Folder";
}

export function createReaderHostBindings(deps: {
  bridge: ShellBridge;
  options: ShellMountOptions;
  surfaceKind: "desktop" | "mobile" | "web";
  overlayHost: () => HTMLElement | null;
  renderRoot: () => HTMLElement | null;
  getState: () => ShellState;
  resyncSession: (fresh: BootstrapPayload) => Promise<void>;
  notifySaved: (kind: "html" | "pdf" | "file", savedPath?: string, fileName?: string) => void;
  notice: (message: string) => void;
}): { saveCopy: ReaderHost["saveCopy"]; services: ChromeBindServices } {
  const { bridge, options, surfaceKind, overlayHost, renderRoot, getState, resyncSession, notifySaved, notice } = deps;
  const saveCopy: ReaderHost["saveCopy"] = async (file, revision, signal) => {
    const kind = file.mediaType === "text/html" ? "html" : file.mediaType === "application/pdf" ? "pdf" : "file";
    if (options.saveCopy) {
      return options.saveCopy(file, revision, signal);
    }
    let res = await bridge.saveCopyWithPath(file, revision, signal);
    if (!res.ok && res.code === "stale" && !signal.aborted) {
      const fresh = await bootstrapShell();
      if (
        fresh &&
        fresh.sessionId === bridge.session?.sessionId &&
        fresh.shellState.markdown === getState().markdown &&
        typeof fresh.revision === "number"
      ) {
        await resyncSession(fresh);
        res = await bridge.saveCopyWithPath(file, fresh.revision, signal);
      }
    }
    if (!res.ok) return res;
    notifySaved(kind, res.value.savedPath, file.suggestedName);
    return { ok: true, value: undefined };
  };
  const services: ChromeBindServices = {
    overlayHost,
    renderRoot,
    readLocalAsset: async (relativePath, limit, signal) => {
      if (signal.aborted) return undefined;
      if (options.readLocalAsset) return options.readLocalAsset(relativePath, limit, signal);
      const asset = await bridge.readLocalAsset(relativePath, limit).catch(() => null);
      return asset ?? undefined;
    },
    readAppData: async (key) => {
      const res = await bridge.appData({ op: "get", key }).catch(() => null);
      if (res?.found && typeof res.value === "string") return res.value;
      try {
        return window.localStorage?.getItem(`fastmd.appdata.${key}`) ?? null;
      } catch {
        return null;
      }
    },
    writeAppData: async (key, value) => {
      const res = await bridge
        .appData(value === null ? { op: "delete", key } : { op: "put", key, value })
        .catch(() => null);
      try {
        if (value === null) window.localStorage?.removeItem(`fastmd.appdata.${key}`);
        else window.localStorage?.setItem(`fastmd.appdata.${key}`, value);
      } catch {}
      return res ? res.ok : true;
    },
    entitlement: async () => {
      const native = await bridge.getEntitlement().catch(() => null);
      return native ?? { tier: "pro", source: "dev" };
    },
    requestPurchase: async (productId) => {
      const next = await bridge.purchaseProduct(productId).catch(() => null);
      return next ? { ok: true, value: next } : { ok: false, code: "unavailable" };
    },
    restorePurchases: async () => {
      const next = await bridge.restorePurchases().catch(() => null);
      return next ? { ok: true, value: next } : { ok: false, code: "unavailable" };
    },
    exportPdf: async (html, suggestedName): Promise<ActionResult<void>> => {
      if (isTauriRuntime()) {
        const reply = await bridge.exportPdf(html, suggestedName).catch(() => ({
          ok: false,
          outcome: "error" as const,
        }));
        if (reply.outcome === "saved") {
          notifySaved("pdf", reply.savedPath, suggestedName);
          return { ok: true, value: undefined };
        }
        if (reply.outcome === "cancelled") return { ok: false, code: "cancelled" };
        if (reply.message) notice(reply.message);
        return { ok: false, code: "unavailable" };
      }
      if (surfaceKind === "web" && typeof window !== "undefined" && typeof window.print === "function") {
        window.print();
        return { ok: true, value: undefined };
      }
      return { ok: false, code: "unavailable" };
    },
  };
  return { saveCopy, services };
}

export function syncStatusBannerDom(
  node: HTMLElement,
  params: {
    transientStatus: string | null;
    statusAction?: StatusBannerAction | null;
    onDismiss?: () => void;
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
    node.replaceChildren();
    return;
  }
  node.hidden = false;
  if (!params.statusAction && !params.onDismiss) {
    node.textContent = message;
    return;
  }
  const doc = node.ownerDocument;
  const textSpan = doc.createElement("span");
  textSpan.className = "status-banner-text";
  textSpan.textContent = message;
  const children: Node[] = [textSpan];
  if (params.statusAction || params.onDismiss) {
    const actions = doc.createElement("span");
    actions.className = "status-banner-actions";
    if (params.statusAction) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "status-banner-btn";
      btn.dataset.action = "status-reveal";
      btn.textContent = params.statusAction.label;
      btn.onclick = params.statusAction.onClick;
      actions.append(btn);
    }
    if (params.onDismiss) {
      const dismiss = doc.createElement("button");
      dismiss.type = "button";
      dismiss.className = "status-banner-dismiss";
      dismiss.dataset.action = "status-dismiss";
      dismiss.setAttribute("aria-label", "Dismiss notice");
      dismiss.title = "Dismiss";
      dismiss.textContent = "×";
      dismiss.onclick = params.onDismiss;
      actions.append(dismiss);
    }
    children.push(actions);
  }
  node.replaceChildren(...children);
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
