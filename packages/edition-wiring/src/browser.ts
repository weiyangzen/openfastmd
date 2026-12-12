import mermaid from 'mermaid';
import type { DiagramSurfacePort } from '@fastmd/diagram-port';
import type { MermaidLike } from '@mallard/render-bw';
import { createOpenEdition } from './index.ts';

let mermaidInitialized = false;

function createBrowserMermaidAdapter(): MermaidLike {
  return {
    initialize(config: Record<string, unknown>) {
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        ...config,
      });
      mermaidInitialized = true;
    },
    async render(id: string, text: string): Promise<{ svg: string }> {
      if (!mermaidInitialized) {
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: 'base',
        });
        mermaidInitialized = true;
      }
      const rendered = await mermaid.render(id, text);
      return { svg: rendered.svg };
    },
  };
}

/** Browser / WebView entrypoint invoked by the shared `ui/` build when wired for the open bundle. */
export function createWiredSurface(doc?: unknown): DiagramSurfacePort {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  return createOpenEdition({
    mermaid: createBrowserMermaidAdapter(),
    document: targetDoc,
    readOnly: true,
  }).surface;
}
