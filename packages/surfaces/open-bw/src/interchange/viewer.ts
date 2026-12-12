import type { Diagnostic, DialectTable } from '@mallard/spec';
import type { MermaidLike, Polarity } from '@mallard/render-bw';
import type {
  DiagramSurfaceElement,
  DiagramSurfaceMountHandle,
  DocumentEdit,
  DualViewMode,
} from '@fastmd/diagram-port';
import { extractDiagramFences } from '@fastmd/diagram-port/linkage';
import type { ExtractedDiagramFence } from '@fastmd/diagram-port/linkage';
import {
  createOpenBWDiagramSurface,
  OpenBWDiagramSurfaceAdapter,
  parseFenceForSurface,
} from '../renderer/index.ts';
import {
  copySource,
  renderOpenBWToolbarHtml,
  toolbarActions,
  viewMatrixTable,
} from './actions.ts';
import {
  applyProseEditPreservingFences,
  inspectClosedMetadata,
  resolveMarkdownBlockTarget,
} from './metadata.ts';
import type {
  OpenBWInterchangeViewerOptions,
  OpenBWMountedSlotHandle,
  OpenBWSlotSummary,
  OpenBWToolbarActionId,
  OpenDocumentReport,
  ProseEditResult,
  ToolbarActionOutcome,
} from './types.ts';

interface ViewerSlotState {
  fenceIndex: number;
  host: DiagramSurfaceElement;
  bodyHost: DiagramSurfaceElement;
  toolbarHost?: DiagramSurfaceElement;
  slotSurface: OpenBWDiagramSurfaceAdapter;
  viewMode: 'graph' | 'matrix';
  polarityOverride?: Polarity;
  surfaceHandle: DiagramSurfaceMountHandle;
  disposed: boolean;
}

interface DomDocumentLike {
  createElement(tag: string): DiagramSurfaceElement & { className?: string };
}

function getFenceOrThrow(fences: readonly ExtractedDiagramFence[], fenceIndex: number): ExtractedDiagramFence {
  const fence = fences[fenceIndex];
  if (!fence) {
    const err = new Error(
      `Diagram fence ${fenceIndex} is out of range (found ${fences.length} fence(s)).`,
    ) as Error & { code: string };
    err.code = 'E_FENCE_OUT_OF_RANGE';
    throw err;
  }
  return fence;
}

function asDomDocument(doc: unknown, el: DiagramSurfaceElement): DomDocumentLike | null {
  const candidate = doc ?? (el as { ownerDocument?: unknown }).ownerDocument;
  if (
    candidate &&
    typeof candidate === 'object' &&
    typeof (candidate as { createElement?: unknown }).createElement === 'function'
  ) {
    return candidate as DomDocumentLike;
  }
  return null;
}

/**
 * Pure monochrome (`chroma = 0`) open-edition structure viewer uniting `OpenBWDiagramSurfaceAdapter`,
 * the minimal 3-action toolbar (`copy-source`, `view-matrix`, `edit-markdown-block`), and verified
 * lossless preservation of closed-edition `mallard:` YAML metadata during prose edits.
 */
export class OpenBWInterchangeViewer {
  readonly edition = 'open' as const;
  readonly colorMode = 'monochrome-bw' as const;
  readonly readOnly = true as const;
  readonly surface: OpenBWDiagramSurfaceAdapter;

  private readonly dialects?: DialectTable;
  private readonly mermaid?: MermaidLike;
  private readonly doc?: unknown;
  private readonly onCopySource?: OpenBWInterchangeViewerOptions['onCopySource'];
  private readonly onEditMarkdownBlock?: OpenBWInterchangeViewerOptions['onEditMarkdownBlock'];
  private polarity: Polarity;
  private globalViewMode: 'graph' | 'matrix' = 'graph';
  private markdown = '';
  private fences: ExtractedDiagramFence[] = [];
  private readonly slotStates = new Map<number, ViewerSlotState>();
  private disposed = false;

  constructor(options: OpenBWInterchangeViewerOptions = {}) {
    this.dialects = options.dialects;
    this.mermaid = options.mermaid;
    this.doc = options.document;
    this.polarity = options.polarity === 'dark' ? 'dark' : 'light';
    this.onCopySource = options.onCopySource;
    this.onEditMarkdownBlock = options.onEditMarkdownBlock;
    this.surface = createOpenBWDiagramSurface({
      dialects: options.dialects,
      mermaid: options.mermaid,
      document: options.document,
      polarity: this.polarity,
      readOnly: true,
    });
  }

  toolbarActions(): OpenBWToolbarActionId[] {
    return toolbarActions();
  }

  getMarkdown(): string {
    return this.markdown;
  }

  getFences(): ExtractedDiagramFence[] {
    return this.fences.map((f) => ({ ...f }));
  }

  /**
   * Open and inspect a Markdown document, validating all Mermaid/Mallard fences and preserving
   * any closed `mallard.style` / `mallard.canvas` YAML metadata with zero errors.
   */
  openMarkdown(markdown: string): OpenDocumentReport {
    if (typeof markdown !== 'string') {
      throw new TypeError('openMarkdown expects a string Markdown document.');
    }
    this.markdown = markdown;
    this.fences = extractDiagramFences(markdown);

    const slots: OpenBWSlotSummary[] = [];
    const diagnostics: Diagnostic[] = [];
    let hasClosedMetadata = false;

    for (const fence of this.fences) {
      const metadata = inspectClosedMetadata(fence.source);
      const parsed = parseFenceForSurface(
        { index: fence.index, lang: fence.lang, source: fence.source },
        this.dialects,
      );
      if (metadata.hasStyle || metadata.hasCanvas || metadata.hasMallardHeader) {
        hasClosedMetadata = true;
      }
      diagnostics.push(...parsed.diagnostics);
      slots.push({
        fence: { ...fence },
        metadata,
        diagnostics: parsed.diagnostics,
      });
    }

    return {
      markdown: this.markdown,
      fences: this.getFences(),
      slots,
      diagnostics,
      errorCount: diagnostics.filter((d) => d.severity === 'error').length,
      hasClosedMetadata,
    };
  }

  private renderSlotToolbar(state: ViewerSlotState, lang: string): string {
    const effectivePolarity = state.polarityOverride ?? this.polarity;
    return renderOpenBWToolbarHtml({
      polarity: effectivePolarity,
      viewMode: state.viewMode,
      fenceIndex: state.fenceIndex,
      lang,
    });
  }

  private syncMountedSlotChrome(state: ViewerSlotState): void {
    if (state.disposed) return;
    const fence = this.fences[state.fenceIndex];
    const lang = fence?.lang ?? 'diagram';
    const toolbarHtml = this.renderSlotToolbar(state, lang);
    if (state.toolbarHost) {
      state.toolbarHost.innerHTML = toolbarHtml;
    } else {
      state.host.innerHTML = `${toolbarHtml}${state.bodyHost.innerHTML ?? ''}`;
    }
    state.host.setAttribute?.('data-open-bw-view-mode', state.viewMode);
    state.host.setAttribute?.('data-fastmd-edition', this.edition);
    state.host.setAttribute?.('data-fastmd-color-mode', this.colorMode);
  }

  private setSlotViewModeSync(state: ViewerSlotState, mode: 'graph' | 'matrix'): void {
    if (state.disposed) return;
    state.viewMode = mode;
    state.slotSurface.setDualViewMode(mode);
    this.syncMountedSlotChrome(state);
  }

  /**
   * Mount a diagram fence slot with the pure-B&W 3-action toolbar and inline surface.
   * Never emits canvas or header patches.
   */
  async mountDocumentSlot(
    el: DiagramSurfaceElement,
    fenceIndex: number,
    opts: { polarity?: Polarity } = {},
  ): Promise<OpenBWMountedSlotHandle> {
    if (this.disposed) {
      throw new Error('OpenBWInterchangeViewer has been disposed.');
    }
    const fence = getFenceOrThrow(this.fences, fenceIndex);
    const existing = this.slotStates.get(fenceIndex);
    if (existing && !existing.disposed) {
      existing.disposed = true;
      existing.surfaceHandle.dispose();
      existing.slotSurface.dispose();
    }

    let state: ViewerSlotState | null = null;
    const viewer = this;
    const domDoc = asDomDocument(this.doc, el);
    let toolbarHost: DiagramSurfaceElement | undefined;
    let bodyHost: DiagramSurfaceElement;

    if (domDoc && typeof el.appendChild === 'function') {
      const tbEl = domDoc.createElement('div');
      tbEl.className = 'fastmd-open-bw-toolbar-slot';
      const bdEl = domDoc.createElement('div');
      bdEl.className = 'fastmd-open-bw-body-slot';
      el.innerHTML = '';
      el.appendChild(tbEl);
      el.appendChild(bdEl);
      toolbarHost = tbEl;
      bodyHost = bdEl;
    } else {
      let cachedBodyHtml = '';
      bodyHost = {
        get innerHTML() {
          return cachedBodyHtml;
        },
        set innerHTML(val: string) {
          cachedBodyHtml = val;
          if (state && !state.disposed) {
            state.host.innerHTML = `${viewer.renderSlotToolbar(state, fence.lang)}${cachedBodyHtml}`;
          }
        },
        setAttribute(name: string, value: string) {
          el.setAttribute?.(name, value);
        },
        querySelector(selector: string) {
          return el.querySelector?.(selector) ?? null;
        },
      };
    }

    const effectivePolarity = opts.polarity ?? this.polarity;
    const slotSurface = createOpenBWDiagramSurface({
      dialects: this.dialects,
      mermaid: this.mermaid,
      document: this.doc,
      polarity: effectivePolarity,
      readOnly: true,
    });
    if (this.globalViewMode !== 'graph') {
      slotSurface.setDualViewMode(this.globalViewMode);
    }

    const surfaceHandle = await slotSurface.mountInline(bodyHost, {
      fence: { index: fence.index, lang: fence.lang, source: fence.source },
      polarity: effectivePolarity,
    });

    state = {
      fenceIndex,
      host: el,
      bodyHost,
      toolbarHost,
      slotSurface,
      viewMode: this.globalViewMode,
      polarityOverride: opts.polarity,
      surfaceHandle,
      disposed: false,
    };

    this.slotStates.set(fenceIndex, state);
    this.syncMountedSlotChrome(state);

    return {
      fenceIndex,
      get diagnostics() {
        return state!.surfaceHandle.diagnostics;
      },
      getViewMode() {
        return state!.viewMode;
      },
      setViewMode(mode: 'graph' | 'matrix') {
        viewer.setSlotViewModeSync(state!, mode);
      },
      toggleMatrixView() {
        return viewer.toggleMatrixView(fenceIndex);
      },
      copySource() {
        return copySource(getFenceOrThrow(viewer.fences, fenceIndex));
      },
      getMarkdownBlockTarget() {
        return resolveMarkdownBlockTarget(viewer.markdown, fenceIndex);
      },
      dispose() {
        if (!state || state.disposed) return;
        state.disposed = true;
        state.surfaceHandle.dispose();
        state.slotSurface.dispose();
        state.host.innerHTML = '';
        if (viewer.slotStates.get(fenceIndex) === state) {
          viewer.slotStates.delete(fenceIndex);
        }
      },
    };
  }

  /** Toggle a mounted diagram between graph view and read-only B&W matrix table view. */
  toggleMatrixView(fenceIndex?: number): DualViewMode {
    if (fenceIndex !== undefined) {
      const state = this.slotStates.get(fenceIndex);
      if (state) {
        const nextMode: 'graph' | 'matrix' = state.viewMode === 'matrix' ? 'graph' : 'matrix';
        this.setSlotViewModeSync(state, nextMode);
        return nextMode;
      }
    }
    const nextMode: 'graph' | 'matrix' = this.globalViewMode === 'matrix' ? 'graph' : 'matrix';
    this.globalViewMode = nextMode;
    this.surface.setDualViewMode(nextMode);
    for (const state of this.slotStates.values()) {
      this.setSlotViewModeSync(state, nextMode);
    }
    return nextMode;
  }

  /** Execute one of the three pure-B&W toolbar actions (`copy-source`, `view-matrix`, `edit-markdown-block`). */
  async triggerAction(
    action: OpenBWToolbarActionId,
    fenceIndex: number,
  ): Promise<ToolbarActionOutcome> {
    const fence = getFenceOrThrow(this.fences, fenceIndex);
    if (action === 'copy-source') {
      const text = copySource(fence);
      await this.onCopySource?.(text, fence);
      return { action: 'copy-source', fenceIndex, text };
    }
    if (action === 'view-matrix') {
      const slotState = this.slotStates.get(fenceIndex);
      const nextMode: 'graph' | 'matrix' =
        slotState ? (slotState.viewMode === 'matrix' ? 'graph' : 'matrix') : 'matrix';
      if (slotState) {
        slotState.viewMode = nextMode;
        slotState.slotSurface.setDualViewMode(nextMode);
        await slotState.slotSurface.applyExternalSourceUpdate(fence.index, fence.source);
        this.syncMountedSlotChrome(slotState);
      }
      const matrixHtml = viewMatrixTable(
        { index: fence.index, lang: fence.lang, source: fence.source },
        {
          dialects: this.dialects,
          polarity: slotState?.polarityOverride ?? this.polarity,
        },
      );
      return { action: 'view-matrix', fenceIndex, mode: nextMode, matrixHtml };
    }
    if (action === 'edit-markdown-block') {
      const target = resolveMarkdownBlockTarget(this.markdown, fenceIndex);
      await this.onEditMarkdownBlock?.(target);
      return { action: 'edit-markdown-block', fenceIndex, target };
    }
    throw new TypeError(`Unknown toolbar action: ${String(action)}`);
  }

  /**
   * Apply a prose edit outside diagram fences and prove that every diagram fence
   * (including closed `mallard:` headers) remains byte-identical.
   */
  editProseParagraph(edit: DocumentEdit): ProseEditResult {
    const result = applyProseEditPreservingFences(this.markdown, edit);
    this.markdown = result.markdown;
    this.fences = result.fences;
    return result;
  }

  /** Re-sync the viewer after an external Markdown document update. */
  async applyExternalMarkdownUpdate(nextMarkdown: string): Promise<OpenDocumentReport> {
    const prevFences = this.fences;
    const report = this.openMarkdown(nextMarkdown);
    for (const [idx, state] of this.slotStates.entries()) {
      const next = this.fences[idx];
      if (!next || state.disposed) continue;
      if (prevFences[idx]?.source !== next.source) {
        await state.slotSurface.applyExternalSourceUpdate(idx, next.source);
      }
      this.syncMountedSlotChrome(state);
    }
    return report;
  }

  setPolarity(polarity: Polarity): void {
    if (polarity !== 'light' && polarity !== 'dark') {
      throw new Error(`Invalid polarity: ${String(polarity)}`);
    }
    this.polarity = polarity;
    this.surface.setPolarity(polarity);
    for (const state of this.slotStates.values()) {
      state.polarityOverride = undefined;
      state.slotSurface.setPolarity(polarity);
      this.syncMountedSlotChrome(state);
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const state of this.slotStates.values()) {
      state.disposed = true;
      state.surfaceHandle.dispose();
      state.slotSurface.dispose();
      state.host.innerHTML = '';
    }
    this.slotStates.clear();
    this.surface.dispose();
  }
}

/** Create the open-edition pure-B&W structure viewer with lossless metadata preservation. */
export function createOpenBWInterchangeViewer(
  options: OpenBWInterchangeViewerOptions = {},
): OpenBWInterchangeViewer {
  return new OpenBWInterchangeViewer(options);
}
