// Headless DOM for mounting DiagramSurfacePort implementations (jsdom sits next to the pinned mermaid).
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, jsdomEntry } from './need.ts';

export async function newDocument(): Promise<{ document: any; window: any; el: () => any }> {
  const dirs = [process.env.FM_JSDOM_DIR ?? '', ...['', 'mallard', 'ui'].map((d) => join(ROOT, d, 'node_modules', 'jsdom'))];
  const dir = dirs.find((d) => d && existsSync(join(d, 'package.json')));
  if (!dir) throw new Error('jsdom not installed (dev dependency next to mermaid; master npm install)');
  const { JSDOM } = await jsdomEntry(dir);
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  const document = dom.window.document;
  return { document, window: dom.window, el: () => document.body.appendChild(document.createElement('div')) };
}

/** A MermaidLike double that records what the upstream adapter hands over and answers with a colourful SVG,
 *  the way upstream mermaid does for themes and `classDef fill:` declarations. */
export function fakeMermaid() {
  const calls = { initialize: [] as any[], render: [] as { id: string; text: string }[] };
  return {
    calls,
    initialize(cfg: any) { calls.initialize.push(cfg); },
    async render(id: string, text: string) {
      calls.render.push({ id, text });
      const fill = /fill:(#[0-9a-fA-F]{3,6})/.exec(text)?.[1] ?? '#ffcc00';
      return { svg: `<svg xmlns="http://www.w3.org/2000/svg" id="${id}" viewBox="0 0 40 20"><style>.node rect{fill:#ECECFF;stroke:#9370DB}</style>`
        + `<g class="node"><rect fill="${fill}" stroke="#ff0000" width="10" height="10"/></g><text fill="#336699" x="12" y="10">n</text></svg>` };
    },
  };
}
