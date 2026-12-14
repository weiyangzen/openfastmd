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
import { linkSelection, updatePaint, stageVector } from './live.ts';
import type { CompiledFence, OpenBWDiagramSurfaceOptions, RenderOpenBWFenceResult } from './types.ts';

interface ActiveMount {
  el: DiagramSurfaceElement;
  fence: DiagramFenceSpec;
  polarityOverride?: Polarity;
  renderToken: number;
  disposed: boolean;
  diagnostics: Diagnostic[];
  result?: RenderOpenBWFenceResult;
  cached?: CompiledFence;
  unlink?: () => void;
  view: DualViewMode;
  input: DiagramFenceInput;
}

function isPromiseLike<T>(val: T | Promise<T>): val is Promise<T> {
  return (
    typeof val === 'object' && val !== null && 'then' in val && typeof (val as Promise<T>).then === 'function'
  );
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

  private readonly lane?: OpenBWDiagramSurfaceOptions['taskLane'];
  private readonly dialects?: DialectTable;
  private readonly mermaid?: MermaidLike;
  private polarity: Polarity;
  private dualViewMode: DualViewMode = 'graph';
  private readOnly: boolean;
  private disposed = false;
  private static instanceSeq = 0;
  private readonly instance = ++OpenBWDiagramSurfaceAdapter.instanceSeq;
  private renderSeq = 0;
  private readonly activeMounts = new Set<ActiveMount>();
  private readonly hostOwners = new WeakMap<object, ActiveMount>();

  constructor(options: OpenBWDiagramSurfaceOptions = {}) {
    this.lane = options.taskLane;
    this.dialects = options.dialects;
    this.mermaid = options.mermaid;
    this.polarity = options.polarity === 'dark' ? 'dark' : 'light';
    this.readOnly = options.readOnly ?? true;
  }

  private nextRenderId(fenceIndex: number): string {
    this.renderSeq += 1;
    return `fastmd-open-bw-${this.instance}-${fenceIndex}-${this.renderSeq}`;
  }

  private commitRenderResult(
    mount: ActiveMount,
    token: number,
    result: RenderOpenBWFenceResult,
    staged = false,
  ): void {
    if (this.disposed || mount.disposed || mount.renderToken !== token) {
      return;
    }
    mount.diagnostics = result.diagnostics;
    mount.result = result;
    mount.cached = result.compiled;
    mount.unlink?.();
    updatePaint(mount.el, result, mount.polarityOverride ?? this.polarity, !staged);
    mount.unlink = linkSelection(mount.el, result);
    mount.el.setAttribute?.('data-fastmd-edition', this.edition);
    mount.el.setAttribute?.('data-fastmd-color-mode', this.colorMode);

    mount.el.setAttribute?.('data-fastmd-readonly', String(this.readOnly));
  }

  private renderMount(mount: ActiveMount): void | Promise<void> {
    if (this.disposed || mount.disposed || mount.input.signal?.aborted) return;
    const token = ++mount.renderToken;

    const opts = {
      polarity: 'light' as const,
      dualViewMode: mount.view,
      renderId: this.nextRenderId(mount.fence.index),
      cached: mount.cached,
    };
    const local = () =>
      renderOpenBWFenceMaybeSync(mount.fence, { ...opts, dialects: this.dialects, mermaid: this.mermaid });
    const { signal, stage } = mount.input;
    signal?.throwIfAborted();
    const remote = this.lane?.render(mount.fence, opts, signal);
    const outcome = remote
      ? remote.catch(() => {
          signal?.throwIfAborted();
          return local();
        })
      : local();
    const commit = (result: RenderOpenBWFenceResult) => {
      signal?.throwIfAborted();
      const element = mount.el as HTMLElement;
      const build =
        stage && result.compiled && element.ownerDocument ? stageVector(element, result.html) : undefined;
      const work = (): false | void => {
        if (mount.disposed || mount.renderToken !== token || this.disposed) return;
        if (build && build() === false) return false;
        this.commitRenderResult(mount, token, result, !!build);
      };
      if (stage && (build || isPromiseLike(outcome))) return stage(work);
      work();
    };
    if (!isPromiseLike(outcome)) return commit(outcome);
    return outcome.then(commit);
  }

  async mountInline(el: DiagramSurfaceElement, input: DiagramFenceInput): Promise<DiagramSurfaceMountHandle> {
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
      previousOwner.unlink?.();
      previousOwner.disposed = true;
      this.activeMounts.delete(previousOwner);
    }

    const mount: ActiveMount = {
      el,
      input,
      view: input.view ?? this.dualViewMode,
      cached: input.scene as CompiledFence | undefined,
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
    try {
      await this.renderMount(mount);
    } catch (error) {
      mount.unlink?.();
      this.activeMounts.delete(mount);
      if (this.hostOwners.get(el) === mount) this.hostOwners.delete(el);
      throw error;
    }

    return {
      get scene() {
        return mount.cached;
      },
      get sceneBytes() {
        return mount.result?.sceneBytes ?? (mount.cached ? 256 + 4 * JSON.stringify(mount.cached).length : 0);
      },
      get views() {
        const ir = mount.result?.ir;
        return ir && (ir.type === 'markovChain' || 'nodes' in ir || ir.type === 'matrix')
          ? (['graph', 'matrix', 'split'] as const)
          : undefined;
      },
      setView: (view: DualViewMode) => {
        if (mount.view === view) return;
        const previous = mount.view;
        mount.view = view;
        const change = this.renderMount(mount);
        if (change)
          return change.catch((error) => {
            if (mount.view === view) mount.view = previous;
            if (!mount.input.signal?.aborted) throw error;
          });
      },
      get diagnostics() {
        return [...mount.diagnostics];
      },
      dispose: () => {
        if (mount.disposed) return;
        mount.unlink?.();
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
      if (mount.result) updatePaint(mount.el, mount.result, polarity);
    }
  }

  setDualViewMode(mode: DualViewMode): void {
    if (mode !== 'graph' && mode !== 'matrix' && mode !== 'split') {
      throw new Error(`Invalid dualViewMode: ${String(mode)}`);
    }
    this.dualViewMode = mode;
    if (this.disposed) return;
    for (const mount of this.activeMounts) {
      mount.view = mode;
      const work = this.renderMount(mount);
      if (work)
        void work.catch(() => {
          /* keep the last complete view */
        });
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
    this.lane?.dispose();
    for (const mount of this.activeMounts) {
      mount.unlink?.();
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
