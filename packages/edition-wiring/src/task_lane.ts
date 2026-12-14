import type { DiagramFenceSpec } from '@fastmd/diagram-port';
import { isMathSource, isTopologySource } from '@mallard/meta';
import type { OpenBWDiagramSurfaceOptions, RenderOpenBWFenceResult } from '@fastmd/open-bw';

type Task = { settle: (value?: RenderOpenBWFenceResult) => void };
type Lane = NonNullable<OpenBWDiagramSurfaceOptions['taskLane']>;

/** One same-origin module worker. Restricted schemes use the scheduled local path. */
export function createTaskLane():
  | (Lane & {
      prepare(fence: DiagramFenceSpec, signal: AbortSignal): void;
    })
  | undefined {
  if (typeof Worker === 'undefined' || !import.meta.url.endsWith('.js')) return;
  const url = new URL(import.meta.url);
  url.pathname = url.pathname.replace(/[^/]*$/, 'reader-worker.js');
  let worker: Worker;
  try {
    worker = new Worker(url, { type: 'module' });
  } catch {
    return;
  }
  let closed = false;
  const tasks = new Map<number, Task>();
  let serial = 0;
  let first:
    { fence: DiagramFenceSpec; signal: AbortSignal; result: Promise<RenderOpenBWFenceResult> } | undefined;
  function dispose() {
    if (closed) return;
    closed = true;
    first = undefined;
    worker.terminate();
    for (const task of tasks.values()) task.settle();
  }
  worker.onerror = dispose;
  worker.onmessageerror = dispose;
  worker.onmessage = ({ data }) => {
    const result = data?.result;
    const valid =
      data?.version === 1 &&
      typeof result?.html === 'string' &&
      Array.isArray(result?.diagnostics) &&
      (!result.compiled || result.compiled.geometry?.version === 1);
    tasks.get(data?.id)?.settle(valid ? result : undefined);
  };
  return {
    dispose,
    // Overlap one bounded worker request with initial placeholder creation.
    // Do not create a surface, issue a second render or bypass the frame ledger.
    prepare(fence, signal) {
      first = undefined;
      if (closed || signal.aborted || tasks.size >= 2) return;
      const result = this.render(
        fence,
        { renderId: crypto.randomUUID(), dualViewMode: 'graph', polarity: 'light' },
        signal,
      );
      if (!result) return;
      first = { fence, signal, result };
      void result.catch(() => {}); // May be cancelled before there is a consumer.
      signal.addEventListener(
        'abort',
        () => {
          if (first?.signal === signal) first = undefined;
        },
        { once: true },
      );
    },
    render(fence, opts, signal) {
      if (
        first &&
        first.signal === signal &&
        first.fence.index === fence.index &&
        first.fence.source === fence.source &&
        first.fence.lang === fence.lang &&
        opts.dualViewMode === 'graph' &&
        !opts.cached
      ) {
        const result = first.result;
        first = undefined;
        return result;
      }
      if (closed || (!isMathSource(fence.source) && !isTopologySource(fence.source))) return;
      const id = ++serial;
      return new Promise((resolve, reject) => {
        const cancel = () => tasks.get(id)?.settle();
        const timeout = setTimeout(dispose, 5000);
        tasks.set(id, {
          settle: (result) => {
            clearTimeout(timeout);
            signal?.removeEventListener('abort', cancel);
            tasks.delete(id);
            if (result) resolve(result);
            else reject(Error('Reader worker unavailable'));
          },
        });
        signal?.addEventListener('abort', cancel, { once: true });
        try {
          worker.postMessage({ version: 1, id, fence, opts });
        } catch {
          cancel();
        }
      });
    },
  };
}
