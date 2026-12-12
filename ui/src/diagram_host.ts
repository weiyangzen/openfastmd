import {
  assertDiagramSurfacePort,
} from "@fastmd/diagram-port";
import type {
  DiagramSourcePatch,
  DiagramSurfaceMountHandle,
  DiagramSurfacePort,
  DualViewMode,
  ExpandedCanvasHandle,
  Polarity,
} from "@fastmd/diagram-port";
import type { DiagramSlot } from "@fastmd/ui-host";

export interface DiagramSlotManagerOptions {
  surface: DiagramSurfacePort | null;
  getPolarity: () => Polarity;
  onEditSource: (slot: DiagramSlot) => void;
  onPatch: (patch: DiagramSourcePatch) => void | Promise<void>;
  onExpandedChange?: (expanded: boolean) => void;
}

export class DiagramSlotManager {
  private surface: DiagramSurfacePort | null;
  private readonly getPolarity: () => Polarity;
  private readonly onEditSource: (slot: DiagramSlot) => void;
  private readonly onPatch: (patch: DiagramSourcePatch) => void | Promise<void>;
  private readonly onExpandedChange?: (expanded: boolean) => void;

  private observer: IntersectionObserver | null = null;
  private renderGeneration = 0;
  private readonly inlineHandles = new Map<number, DiagramSurfaceMountHandle>();
  private readonly mountedSlots = new Set<number>();
  private expandedHandle: ExpandedCanvasHandle | null = null;
  private expandedHost: HTMLElement | null = null;
  private expandedSlot: DiagramSlot | null = null;
  private currentViewMode: DualViewMode = "graph";

  constructor(options: DiagramSlotManagerOptions) {
    this.surface = options.surface ?? null;
    if (this.surface !== null) {
      assertDiagramSurfacePort(this.surface);
    }
    this.getPolarity = options.getPolarity;
    this.onEditSource = options.onEditSource;
    this.onPatch = options.onPatch;
    this.onExpandedChange = options.onExpandedChange;
  }

  getSurfacePort(): DiagramSurfacePort | null {
    return this.surface;
  }

  setSurfacePort(surface: DiagramSurfacePort | null): void {
    if (surface !== null) {
      assertDiagramSurfacePort(surface);
    }
    this.clearInlineMounts();
    this.collapseExpandedCanvas();
    this.surface = surface;
    this.surface?.setPolarity(this.getPolarity());
  }

  setPolarity(polarity: Polarity): void {
    this.surface?.setPolarity(polarity);
  }

  setDualViewMode(mode: DualViewMode): void {
    this.currentViewMode = mode;
    this.surface?.setDualViewMode(mode);
  }

  isExpanded(): boolean {
    return this.expandedHandle !== null || this.expandedSlot !== null;
  }

  syncSlots(
    renderRoot: HTMLElement,
    slots: readonly DiagramSlot[],
    expandedOverlay: HTMLElement,
  ): void {
    this.clearInlineMounts();
    this.expandedHost = expandedOverlay;
    const generation = ++this.renderGeneration;

    const slotByIndex = new Map<number, DiagramSlot>();
    for (const slot of slots) {
      slotByIndex.set(slot.index, slot);
    }
    if (this.expandedSlot) {
      const updatedExpanded = slotByIndex.get(this.expandedSlot.index);
      if (updatedExpanded) {
        this.expandedSlot = updatedExpanded;
      }
    }

    const slotNodes = Array.from(
      renderRoot.querySelectorAll<HTMLElement>(".diagram-slot[data-diagram-index]"),
    );
    if (slotNodes.length === 0) {
      return;
    }

    const mountTargetMap = new Map<Element, { slot: DiagramSlot; mountEl: HTMLElement }>();

    for (const slotEl of slotNodes) {
      const idx = Number.parseInt(slotEl.dataset.diagramIndex || "", 10);
      const slot = slotByIndex.get(idx);
      if (!slot) {
        continue;
      }

      const mountEl = this.decorateSlotCard(slotEl, slot, expandedOverlay);
      mountTargetMap.set(slotEl, { slot, mountEl });
    }

    if (typeof IntersectionObserver !== "undefined") {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (generation !== this.renderGeneration) {
            return;
          }
          for (const entry of entries) {
            if (!entry.isIntersecting && entry.intersectionRatio <= 0) {
              continue;
            }
            const item = mountTargetMap.get(entry.target);
            if (!item) {
              continue;
            }
            this.observer?.unobserve(entry.target);
            void this.mountInlineSlot(item.slot, item.mountEl, generation);
          }
        },
        { rootMargin: "200px 0px", threshold: 0 },
      );

      for (const slotEl of slotNodes) {
        if (mountTargetMap.has(slotEl)) {
          this.observer.observe(slotEl);
        }
      }
      return;
    }

    for (const { slot, mountEl } of mountTargetMap.values()) {
      void this.mountInlineSlot(slot, mountEl, generation);
    }
  }

  private decorateSlotCard(
    slotEl: HTMLElement,
    slot: DiagramSlot,
    expandedOverlay: HTMLElement,
  ): HTMLElement {
    const doc = slotEl.ownerDocument;
    slotEl.classList.add("diagram-card");
    slotEl.replaceChildren();

    const bar = doc.createElement("div");
    bar.className = "diagram-card-bar";
    bar.dataset.role = "diagram-card-bar";

    const badge = doc.createElement("span");
    badge.className = "diagram-lang-badge";
    badge.textContent = slot.lang;
    bar.appendChild(badge);

    const actions = doc.createElement("div");
    actions.className = "diagram-card-actions";

    if (this.surface?.supportsInteractiveCanvas) {
      const expandBtn = doc.createElement("button");
      expandBtn.type = "button";
      expandBtn.className = "diagram-action-btn";
      expandBtn.dataset.action = "diagram-expand";
      expandBtn.textContent = "Expand Canvas";
      expandBtn.addEventListener("click", () => {
        void this.openExpandedCanvas(slot, expandedOverlay);
      });
      actions.appendChild(expandBtn);

      for (const mode of ["graph", "matrix", "split"] as const) {
        const viewBtn = doc.createElement("button");
        viewBtn.type = "button";
        viewBtn.className = "diagram-action-btn";
        viewBtn.dataset.action = "diagram-view";
        viewBtn.dataset.viewMode = mode;
        viewBtn.textContent = mode[0].toUpperCase() + mode.slice(1);
        viewBtn.addEventListener("click", () => {
          this.setDualViewMode(mode);
        });
        actions.appendChild(viewBtn);
      }
    }

    const editBtn = doc.createElement("button");
    editBtn.type = "button";
    editBtn.className = "diagram-action-btn";
    editBtn.dataset.action = "diagram-edit-source";
    editBtn.textContent = "Edit Source";
    editBtn.addEventListener("click", () => {
      this.onEditSource(slot);
    });
    actions.appendChild(editBtn);

    bar.appendChild(actions);

    const mountEl = doc.createElement("div");
    mountEl.className = "diagram-mount-target";
    mountEl.dataset.role = "diagram-mount";
    mountEl.dataset.diagramIndex = String(slot.index);

    slotEl.append(bar, mountEl);
    return mountEl;
  }

  private async mountInlineSlot(
    slot: DiagramSlot,
    mountEl: HTMLElement,
    generation: number,
  ): Promise<void> {
    if (this.mountedSlots.has(slot.index) || generation !== this.renderGeneration) {
      return;
    }
    this.mountedSlots.add(slot.index);

    if (!this.surface) {
      mountEl.dataset.surfaceStatus = "unattached";
      return;
    }

    mountEl.dataset.surfaceStatus = "mounting";
    try {
      const handle = await this.surface.mountInline(mountEl, {
        fence: { index: slot.index, lang: slot.lang, source: slot.source },
        polarity: this.getPolarity(),
        onPatch: (patch) => {
          void this.onPatch(patch);
        },
      });
      if (generation !== this.renderGeneration) {
        handle.dispose();
        return;
      }
      this.inlineHandles.set(slot.index, handle);
      mountEl.dataset.surfaceStatus = "mounted";
    } catch (error) {
      mountEl.dataset.surfaceStatus = "error";
      console.warn(`Diagram slot ${slot.index} failed to mount:`, error);
    }
  }

  async openExpandedCanvas(slot: DiagramSlot, overlayHost: HTMLElement): Promise<void> {
    if (!this.surface || !this.surface.supportsInteractiveCanvas) {
      return;
    }
    this.collapseExpandedCanvas();
    this.expandedHost = overlayHost;
    this.expandedSlot = slot;
    this.onExpandedChange?.(true);

    const doc = overlayHost.ownerDocument;
    overlayHost.replaceChildren();
    overlayHost.hidden = false;

    const panel = doc.createElement("div");
    panel.className = "diagram-expanded-panel";

    const header = doc.createElement("div");
    header.className = "diagram-expanded-header";

    const title = doc.createElement("strong");
    title.textContent = `${slot.lang} #${slot.index + 1}`;
    header.appendChild(title);

    const controls = doc.createElement("div");
    controls.className = "diagram-expanded-controls";

    for (const mode of ["graph", "matrix", "split"] as const) {
      const viewBtn = doc.createElement("button");
      viewBtn.type = "button";
      viewBtn.className = "diagram-action-btn";
      viewBtn.dataset.action = "diagram-view";
      viewBtn.dataset.viewMode = mode;
      viewBtn.setAttribute("aria-pressed", String(this.currentViewMode === mode));
      viewBtn.textContent = mode[0].toUpperCase() + mode.slice(1);
      viewBtn.addEventListener("click", () => {
        this.setDualViewMode(mode);
        for (const sibling of controls.querySelectorAll<HTMLButtonElement>('[data-action="diagram-view"]')) {
          sibling.setAttribute("aria-pressed", String(sibling.dataset.viewMode === mode));
        }
      });
      controls.appendChild(viewBtn);
    }

    const editBtn = doc.createElement("button");
    editBtn.type = "button";
    editBtn.className = "diagram-action-btn";
    editBtn.dataset.action = "diagram-expanded-edit";
    editBtn.textContent = "Edit Source";
    editBtn.addEventListener("click", () => {
      this.collapseExpandedCanvas();
      this.onEditSource(slot);
    });
    controls.appendChild(editBtn);

    const closeBtn = doc.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "diagram-action-btn primary";
    closeBtn.dataset.action = "diagram-collapse";
    closeBtn.textContent = "Collapse (Esc)";
    closeBtn.addEventListener("click", () => {
      this.collapseExpandedCanvas();
    });
    controls.appendChild(closeBtn);

    header.appendChild(controls);

    const mountBody = doc.createElement("div");
    mountBody.className = "diagram-expanded-mount";
    mountBody.dataset.role = "diagram-expanded-mount";

    panel.append(header, mountBody);
    overlayHost.appendChild(panel);

    const handle = await this.surface.mountExpandedCanvas(mountBody, {
      fence: { index: slot.index, lang: slot.lang, source: slot.source },
      polarity: this.getPolarity(),
      onPatch: (patch) => {
        void this.onPatch(patch);
      },
    });
    if (this.expandedSlot !== slot) {
      handle.dispose();
      return;
    }
    this.expandedHandle = handle;
  }

  collapseExpandedCanvas(): boolean {
    if (!this.expandedHandle && !this.expandedSlot) {
      return false;
    }
    this.expandedHandle?.dispose();
    this.expandedHandle = null;
    this.expandedSlot = null;
    if (this.expandedHost) {
      this.expandedHost.hidden = true;
      this.expandedHost.replaceChildren();
    }
    this.onExpandedChange?.(false);
    return true;
  }

  private clearInlineMounts(): void {
    this.observer?.disconnect();
    this.observer = null;
    this.mountedSlots.clear();
    for (const handle of this.inlineHandles.values()) {
      handle.dispose();
    }
    this.inlineHandles.clear();
  }

  dispose(): void {
    this.renderGeneration += 1;
    this.clearInlineMounts();
    this.collapseExpandedCanvas();
  }
}
