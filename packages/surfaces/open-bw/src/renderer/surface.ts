import type { Diagnostic, DialectTable } from '@mallard/spec';
import type { MermaidLike, Polarity } from '@mallard/render-bw';
import type {
  DiagramFenceInput,
  DiagramFenceSpec,
  DiagramSurfaceElement,
  DiagramSurfaceMountHandle,
  DiagramSurfacePort,
  DualViewMode,
  ExpandedCanvasHandle,
} from '@fastmd/diagram-port';
import { renderOpenBWFenceMaybeSync } from './render_pipeline.ts';
import type { OpenBWDiagramSurfaceOptions, RenderOpenBWFenceResult } from './types.ts';

interface ActiveMount {
  el: DiagramSurfaceElement;
  fence: DiagramFenceSpec;
  polarityOverride?: Polarity;
  renderToken: number;
  disposed: boolean;
  diagnostics: Diagnostic[];
}

function isPromiseLike<T>(val: T | Promise<T>): val is Promise<T> {
  return typeof val === 'object' && val !== null && 'then' in val && typeof (val as Promise<T>).then === 'function';
}

/**
 * Pure black-and-white (`chroma = 0`) open-edition implementation of `DiagramSurfacePort`.
 * Supports inline monochrome rendering of native Mermaid diagrams (via `@mallard/render-bw`'s
 * upstream adapter) and all 7 mathematical topologies + matrices (via `@mallard/render-bw`),
 * with read-only dual-view switching and B&W diagnostic cards. Never emits source/header patches.
 */
export class OpenBWDiagramSurfaceAdapter implements DiagramSurfacePort {
  readonly edition = 'open' as const;
  readonly colorMode = 'monochrome-bw' as const;
  readonly supportsInteractiveCanvas = false;
  readonly supportsStylePresets = false;

  private readonly dialects?: DialectTable;
  private readonly mermaid?: MermaidLike;
  private polarity: Polarity;
  private dualViewMode: DualViewMode = 'graph';
  private readOnly: boolean;
  private disposed = false;
  private renderSeq = 0;
  private readonly activeMounts = new Set<ActiveMount>();
  private readonly hostOwners = new WeakMap<object, ActiveMount>();

  constructor(options: OpenBWDiagramSurfaceOptions = {}) {
    this.dialects = options.dialects;
    this.mermaid = options.mermaid;
    this.polarity = options.polarity === 'dark' ? 'dark' : 'light';
    this.readOnly = options.readOnly ?? true;
  }

  private nextRenderId(fenceIndex: number): string {
    this.renderSeq += 1;
    return `fastmd-open-bw-${fenceIndex}-${this.renderSeq}`;
  }

  private commitRenderResult(
    mount: ActiveMount,
    token: number,
    effectivePolarity: Polarity,
    result: RenderOpenBWFenceResult,
  ): void {
    if (this.disposed || mount.disposed || mount.renderToken !== token) {
      return;
    }
    mount.diagnostics = result.diagnostics;
    mount.el.innerHTML = result.html;
    mount.el.setAttribute?.('data-fastmd-edition', this.edition);
    mount.el.setAttribute?.('data-fastmd-color-mode', this.colorMode);
    mount.el.setAttribute?.('data-fastmd-polarity', effectivePolarity);
    mount.el.setAttribute?.('data-fastmd-readonly', String(this.readOnly));
  }

  private renderMount(mount: ActiveMount): void | Promise<void> {
    if (this.disposed || mount.disposed) return;
    const token = ++mount.renderToken;
    const effectivePolarity = mount.polarityOverride ?? this.polarity;

    const outcome = renderOpenBWFenceMaybeSync(mount.fence, {
      dialects: this.dialects,
      mermaid: this.mermaid,
      polarity: effectivePolarity,
      dualViewMode: this.dualViewMode,
      renderId: this.nextRenderId(mount.fence.index),
    });

    if (!isPromiseLike(outcome)) {
      this.commitRenderResult(mount, token, effectivePolarity, outcome);
      return;
    }

    return outcome.then(
      (result) => {
        this.commitRenderResult(mount, token, effectivePolarity, result);
      },
      (err) => {
        if (this.disposed || mount.disposed || mount.renderToken !== token) return;
        const msg = err instanceof Error ? err.message : String(err);
        mount.diagnostics = [
          { code: 'E_SYNTAX', severity: 'error', line: 1, column: 1, message: msg },
        ];
      },
    );
  }

  async mountInline(
    el: DiagramSurfaceElement,
    input: DiagramFenceInput,
  ): Promise<DiagramSurfaceMountHandle> {
    if (!el || typeof el !== 'object') {
      throw new Error('mountInline requires a valid DiagramSurfaceElement host');
    }
    if (!input || !input.fence) {
      throw new Error('mountInline requires input.fence');
    }
    if (this.disposed) {
      throw new Error('OpenBWDiagramSurfaceAdapter has been disposed');
    }

    const previousOwner = this.hostOwners.get(el);
    if (previousOwner && !previousOwner.disposed) {
      previousOwner.disposed = true;
      this.activeMounts.delete(previousOwner);
    }

    const mount: ActiveMount = {
      el,
      fence: {
        index: input.fence.index,
        lang: input.fence.lang,
        source: input.fence.source,
      },
      polarityOverride: input.polarity,
      renderToken: 0,
      disposed: false,
      diagnostics: [],
    };

    this.activeMounts.add(mount);
    this.hostOwners.set(el, mount);

    // Note: input.onPatch is intentionally never invoked in the open edition.
    await this.renderMount(mount);

    return {
      get diagnostics() {
        return [...mount.diagnostics];
      },
      dispose: () => {
        if (mount.disposed) return;
        mount.disposed = true;
        this.activeMounts.delete(mount);
        if (this.hostOwners.get(mount.el) === mount) {
          this.hostOwners.delete(mount.el);
          mount.el.innerHTML = '';
        }
      },
    };
  }

  async mountExpandedCanvas(
    _el: DiagramSurfaceElement,
    _input: DiagramFenceInput,
  ): Promise<ExpandedCanvasHandle> {
    const err = new Error(
      'Expanded interactive canvas is unsupported in the open monochrome edition.',
    ) as Error & { code: string };
    err.code = 'E_CANVAS_UNSUPPORTED';
    throw err;
  }

  setPolarity(polarity: Polarity): void {
    if (polarity !== 'light' && polarity !== 'dark') {
      throw new Error(`Invalid polarity: ${String(polarity)}`);
    }
    this.polarity = polarity;
    if (this.disposed) return;
    for (const mount of this.activeMounts) {
      mount.polarityOverride = undefined;
      void this.renderMount(mount);
    }
  }

  setDualViewMode(mode: DualViewMode): void {
    if (mode !== 'graph' && mode !== 'matrix' && mode !== 'split') {
      throw new Error(`Invalid dualViewMode: ${String(mode)}`);
    }
    this.dualViewMode = mode;
    if (this.disposed) return;
    for (const mount of this.activeMounts) {
      void this.renderMount(mount);
    }
  }

  applyExternalSourceUpdate(fenceIndex: number, source: string): Promise<void> {
    if (this.disposed) return Promise.resolve();
    const pending: Promise<void>[] = [];
    for (const mount of this.activeMounts) {
      if (mount.fence.index !== fenceIndex) continue;
      mount.fence = { ...mount.fence, source };
      const maybe = this.renderMount(mount);
      if (maybe) pending.push(maybe);
    }
    return Promise.all(pending).then(() => undefined);
  }

  setReadOnly(readOnly: boolean): void {
    this.readOnly = Boolean(readOnly);
    if (this.disposed) return;
    for (const mount of this.activeMounts) {
      mount.el.setAttribute?.('data-fastmd-readonly', String(this.readOnly));
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const mount of this.activeMounts) {
      mount.disposed = true;
      if (this.hostOwners.get(mount.el) === mount) {
        this.hostOwners.delete(mount.el);
        mount.el.innerHTML = '';
      }
    }
    this.activeMounts.clear();
  }
}

/**
 * Create the open-edition pure black-and-white (`chroma = 0`) `DiagramSurfacePort` adapter.
 */
export function createOpenBWDiagramSurface(
  options: OpenBWDiagramSurfaceOptions = {},
): OpenBWDiagramSurfaceAdapter {
  return new OpenBWDiagramSurfaceAdapter(options);
}
