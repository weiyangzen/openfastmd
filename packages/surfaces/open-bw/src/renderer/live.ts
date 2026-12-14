import { getPalette, LIGHT_PALETTE, type Polarity } from '@mallard/render-bw';
import { isMathIR, projectMarkov } from '@mallard/core';
import type { DiagramSurfaceElement } from '@fastmd/diagram-port';
import type { RenderOpenBWFenceResult } from './types.ts';

const slots = new Map(
  Object.entries(LIGHT_PALETTE)
    .filter(([k]) => k !== 'polarity' && !k.startsWith('badge'))
    .map(([k, v]) => [v, k as keyof typeof LIGHT_PALETTE]),
);
function recolor(value: string, polarity?: Polarity) {
  return value.replace(/#[\da-f]{6}\b/gi, (color) => {
    const key = slots.get(color.toLowerCase());
    return !key ? color : polarity ? getPalette(polarity)[key] : 'var(--bw-' + key + ')';
  });
}
// Restrict substitutions to paint attributes and style declarations. Labels may themselves contain hex strings.
export function bindPaint(markup: string, polarity?: Polarity) {
  return markup
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>|<[^>]+>/gi, (tag) =>
      tag.startsWith('<style')
        ? recolor(tag, polarity)
        : tag.replace(/\s(?:fill|stroke|color|stop-color|style)="[^"]*"/gi, (attr) => recolor(attr, polarity)),
    )
    .replace(
      /data-(fastmd|mallard)-polarity="light"/g,
      (_, prefix) => 'data-' + prefix + '-polarity="' + (polarity ?? 'light') + '"',
    );
}

export function updatePaint(
  host: DiagramSurfaceElement,
  result: RenderOpenBWFenceResult,
  polarity: Polarity,
  initial = false,
) {
  const node = host as HTMLElement;
  if (node.style?.setProperty) {
    if (initial) node.innerHTML = bindPaint(result.html);
    for (const key of slots.values()) node.style.setProperty('--bw-' + key, getPalette(polarity)[key]);
    node.querySelectorAll('[data-fastmd-polarity],[data-mallard-polarity]').forEach((el) => {
      for (const key of ['data-fastmd-polarity', 'data-mallard-polarity'])
        if (el.hasAttribute(key)) el.setAttribute(key, polarity);
    });
  } else host.innerHTML = bindPaint(result.html, polarity);
  host.setAttribute?.('data-fastmd-polarity', polarity);
}

export function linkSelection(host: DiagramSurfaceElement, { hits, ir }: RenderOpenBWFenceResult) {
  const root = host as HTMLElement;
  if (!root.addEventListener || !hits || !ir || !isMathIR(ir) || ir.type !== 'markovChain') return;
  const cells = projectMarkov(ir).cells.flat();
  const ids = new Map<string, string[]>();
  for (const { rowId, colId, edgeIds } of cells) {
    const id = rowId + ':' + colId;
    ids.set(id, [id, ...edgeIds]);
    for (const edge of edgeIds) ids.set(edge, [id, ...edgeIds]);
  }
  const keys = hits.map(({ pick: p }) =>
    p.cellRef ? p.cellRef.rowId + ':' + p.cellRef.colId : (p.edgeId ?? p.nodeId),
  );
  const targets = Array.from(root.querySelectorAll<SVGElement>('[data-pick]'));
  function activate(event: Event) {
    if ('key' in event && event.key !== 'Enter' && event.key !== ' ') return;
    const picked = (event.target as Element).closest<SVGElement>('[data-pick]');
    if (!picked) return;
    event.preventDefault();
    const key = keys[Number(picked.dataset.pick)];
    if (!key) return;
    const selected = new Set(ids.get(key) ?? [key]);
    targets.forEach((el, i) => {
      const match = selected.has(keys[i] ?? '');
      el.setAttribute('aria-pressed', String(match));
      el.style.stroke = match ? 'var(--bw-text)' : '';
      el.style.strokeWidth = match ? '2' : '';
      el.style.strokeDasharray = match ? '4 2' : '';
    });
  }
  root.addEventListener('click', activate);
  root.addEventListener('keydown', activate);
  return () => {
    root.removeEventListener('click', activate);
    root.removeEventListener('keydown', activate);
  };
}

/**
 * Only VectorWriter output has this closed, flat grammar. Split at complete
 * children (a hatch definition is a single unit). Never split arbitrary HTML
 * or upstream SVG. During a view change keep the previous surface visible.
 */
export function stageVector(host: HTMLElement, html: string) {
  const start = html.indexOf('<svg ');
  const end = html.indexOf('</svg>', start);
  if (start < 0 || end < 0) return;
  const first = html.indexOf('>', start) + 1;
  const unit =
    /(?:<defs>.*?<\/defs>|<(title|desc|text)\b[^>]*>[^<]*<\/\1>|<(?:rect|ellipse|line|path)\b[^>]*\/>)/sy;
  let svg: SVGSVGElement;
  let wrapper: HTMLElement;
  let cursor = first;
  return (): false | void => {
    const deadline = performance.now() + 0.5;
    if (!wrapper) {
      wrapper = host.ownerDocument.createElement('div');
      wrapper.innerHTML = bindPaint(html.slice(0, first) + html.slice(end));
      svg = wrapper.querySelector('svg')!;
    }
    // At most 24 children, each containing at most four elements.
    for (let batch = 0; cursor < end && batch < 3; batch++) {
      const from = cursor;
      for (let n = 0; n < 8 && cursor < end; n++) {
        unit.lastIndex = cursor;
        if (!unit.test(html) || unit.lastIndex > end) throw Error('Unexpected vector child');
        cursor = unit.lastIndex;
      }
      svg.insertAdjacentHTML('beforeend', bindPaint(html.slice(from, cursor)));
      if (performance.now() >= deadline) break;
    }
    if (cursor < end) return false;
    host.replaceChildren(...Array.from(wrapper.childNodes));
  };
}
