export { bindReader } from './index.ts';
import type { DiagramFenceSpec, DiagramSurfacePort } from '@fastmd/diagram-port';
import type { MermaidLike } from '@mallard/render-bw';
import { createTaskLane } from './task_lane.ts';
import { createOpenEdition } from './index.ts';

// The upstream runtime owns process-global configuration. Serialize each init/render pair.
let lane = Promise.resolve();
function createBrowserMermaidAdapter(): MermaidLike {
  let config: Record<string, unknown> = {};
  return {
    initialize(next) {
      config = next;
    },
    render(id, text) {
      const params = config;
      const result = lane.then(async () => {
        const { default: runtime } = await import('mermaid');
        runtime.initialize({ ...params, startOnLoad: false, securityLevel: 'strict' });
        const { svg } = await runtime.render(id, text);
        return { svg };
      });
      lane = result.then(
        () => {},
        () => {},
      );
      return result;
    },
  };
}

/** Browser / WebView entrypoint invoked by the shared `ui/` build when wired for the open bundle. */
export function createWiredSurface(doc?: unknown): DiagramSurfacePort {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  const taskLane = createTaskLane();
  const { surface } = createOpenEdition({
    mermaid: createBrowserMermaidAdapter(),
    document: targetDoc,
    taskLane,
    readOnly: true,
  });
  if (taskLane) lanes.set(surface, taskLane);
  return surface;
}

const lanes = new WeakMap<DiagramSurfacePort, NonNullable<ReturnType<typeof createTaskLane>>>();
export function prepareFirst(surface: DiagramSurfacePort, fence: DiagramFenceSpec, signal: AbortSignal) {
  lanes.get(surface)?.prepare(fence, signal);
}
