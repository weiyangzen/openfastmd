import type {
  DagIR,
  EdgeSpec,
  GenericNodeLinkIR,
  GraphIR,
  MatrixIR,
  NodeSpec,
} from '@mallard/core';
import {
  drawCurvedPath,
  drawHeaderBanner,
  drawInvertedBadge,
  drawNodeBox,
  escXml,
  measureTextWidth,
  svgDocument,
  truncateText,
} from './svg_primitives.ts';
import type { MonochromePalette, NodeBoxStyle, RectBox } from './svg_primitives.ts';

export interface LayeredNodeInput {
  id: string;
  lines: string[];
  style: NodeBoxStyle;
}

export interface LayeredEdgeInput {
  from: string;
  to: string;
  label?: string;
  dashed?: string;
  bidirectional?: boolean;
  directed?: boolean;
  strong?: boolean;
}

export function renderLayeredGraph(
  nodesIn: readonly LayeredNodeInput[],
  edgesIn: readonly LayeredEdgeInput[],
  direction: 'LR' | 'TD',
  banner: string,
  diagramKind: string,
  pal: MonochromePalette,
): string {
  const nodeMap = new Map<string, LayeredNodeInput>();
  const orderedIds: string[] = [];
  for (const n of nodesIn) {
    if (!nodeMap.has(n.id)) {
      nodeMap.set(n.id, n);
      orderedIds.push(n.id);
    }
  }
  for (const e of edgesIn) {
    for (const id of [e.from, e.to]) {
      if (!nodeMap.has(id)) {
        nodeMap.set(id, { id, lines: [truncateText(id, 30)], style: {} });
        orderedIds.push(id);
      }
    }
  }

  if (orderedIds.length === 0) {
    const emptyBox = drawNodeBox(24, 44, 150, 44, ['(empty)'], pal, { dashed: true });
    return svgDocument(200, 112, pal, drawHeaderBanner(banner, pal) + emptyBox, diagramKind);
  }

  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const id of orderedIds) {
    adj.set(id, []);
    inDeg.set(id, 0);
  }
  for (const e of edgesIn) {
    if (e.bidirectional || e.from === e.to) continue;
    adj.get(e.from)!.push(e.to);
    inDeg.set(e.to, (inDeg.get(e.to) ?? 0) + 1);
  }

  const layerOf = new Map<string, number>();
  const visited = new Set<string>();
  const queue: string[] = orderedIds.filter((id) => (inDeg.get(id) ?? 0) === 0);
  for (const id of queue) layerOf.set(id, 0);

  while (visited.size < orderedIds.length) {
    if (queue.length === 0) {
      const nextSeed = orderedIds.find((id) => !visited.has(id));
      if (!nextSeed) break;
      if (!layerOf.has(nextSeed)) layerOf.set(nextSeed, 0);
      queue.push(nextSeed);
    }
    const u = queue.shift()!;
    if (visited.has(u)) continue;
    visited.add(u);
    const uLayer = layerOf.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      if (!visited.has(v)) {
        layerOf.set(v, Math.max(layerOf.get(v) ?? 0, uLayer + 1));
      }
      const nextDeg = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, nextDeg);
      if (nextDeg <= 0 && !visited.has(v)) queue.push(v);
    }
  }

  const layers = new Map<number, string[]>();
  let maxLayer = 0;
  for (const id of orderedIds) {
    const l = layerOf.get(id) ?? 0;
    maxLayer = Math.max(maxLayer, l);
    if (!layers.has(l)) layers.set(l, []);
    layers.get(l)!.push(id);
  }

  const sizes = new Map<string, { w: number; h: number }>();
  for (const id of orderedIds) {
    const n = nodeMap.get(id)!;
    const badgeW = n.style.badge ? measureTextWidth(n.style.badge, 9) + 28 : 0;
    const w = Math.max(
      96,
      badgeW,
      ...n.lines.map((l, idx) => measureTextWidth(l, idx === 0 ? 12 : 10) + 26),
    );
    const h = Math.max(42, n.lines.length * 15 + 18);
    sizes.set(id, { w, h });
  }

  const boxes = new Map<string, RectBox>();
  const gapMain = 64;
  const gapCross = 28;
  let maxX = 200;
  let maxY = 120;

  if (direction === 'LR') {
    let curX = 24;
    for (let l = 0; l <= maxLayer; l++) {
      const colIds = layers.get(l) ?? [];
      const colW = Math.max(96, ...colIds.map((id) => sizes.get(id)!.w));
      let curY = 48;
      for (const id of colIds) {
        const sz = sizes.get(id)!;
        const x = curX + (colW - sz.w) / 2;
        boxes.set(id, { x, y: curY, w: sz.w, h: sz.h });
        maxX = Math.max(maxX, x + sz.w);
        maxY = Math.max(maxY, curY + sz.h);
        curY += sz.h + gapCross;
      }
      curX += colW + gapMain;
    }
  } else {
    let curY = 48;
    for (let l = 0; l <= maxLayer; l++) {
      const rowIds = layers.get(l) ?? [];
      const rowH = Math.max(42, ...rowIds.map((id) => sizes.get(id)!.h));
      let curX = 24;
      for (const id of rowIds) {
        const sz = sizes.get(id)!;
        const y = curY + (rowH - sz.h) / 2;
        boxes.set(id, { x: curX, y, w: sz.w, h: sz.h });
        maxX = Math.max(maxX, curX + sz.w);
        maxY = Math.max(maxY, y + sz.h);
        curX += sz.w + gapCross;
      }
      curY += rowH + gapMain;
    }
  }

  const pairCounts = new Map<string, number>();
  const edgeParts: string[] = [];
  for (const e of edgesIn) {
    const a = boxes.get(e.from);
    const b = boxes.get(e.to);
    if (!a || !b) continue;
    const key = [e.from, e.to].sort().join('->');
    const seenIdx = pairCounts.get(key) ?? 0;
    pairCounts.set(key, seenIdx + 1);
    const offset = seenIdx === 0 ? 0 : (seenIdx % 2 === 1 ? 1 : -1) * Math.ceil(seenIdx / 2) * 18;

    const lFrom = layerOf.get(e.from) ?? 0;
    const lTo = layerOf.get(e.to) ?? 0;
    let d: string;
    let labelPos: { x: number; y: number };

    if (e.from === e.to) {
      const sx = a.x + a.w * 0.75;
      const sy = a.y;
      const topY = sy - 34 - seenIdx * 14;
      d = `M ${sx} ${sy} C ${sx + 20} ${topY}, ${a.x + a.w * 0.25 - 20} ${topY}, ${a.x + a.w * 0.25} ${sy}`;
      labelPos = { x: a.x + a.w / 2, y: topY - 4 };
      maxY = Math.max(maxY, a.y + a.h);
    } else if (lFrom >= lTo) {
      // Back-edge or same-layer arc routed outside the main flow
      const sx = a.x + a.w / 2;
      const sy = a.y + a.h;
      const tx = b.x + b.w / 2;
      const ty = b.y + b.h;
      const arcY = Math.max(sy, ty) + 34 + seenIdx * 18;
      d = `M ${sx} ${sy} C ${sx} ${arcY}, ${tx} ${arcY}, ${tx} ${ty}`;
      labelPos = { x: (sx + tx) / 2, y: arcY - 6 };
      maxY = Math.max(maxY, arcY + 12);
    } else if (direction === 'LR') {
      const sx = a.x + a.w;
      const sy = a.y + a.h / 2 + offset * 0.4;
      const tx = b.x;
      const ty = b.y + b.h / 2 + offset * 0.4;
      const mx = (sx + tx) / 2;
      d = `M ${sx} ${sy} C ${mx} ${sy + offset}, ${mx} ${ty + offset}, ${tx} ${ty}`;
      labelPos = { x: mx, y: (sy + ty) / 2 + offset * 0.65 };
    } else {
      const sx = a.x + a.w / 2 + offset * 0.4;
      const sy = a.y + a.h;
      const tx = b.x + b.w / 2 + offset * 0.4;
      const ty = b.y;
      const my = (sy + ty) / 2;
      d = `M ${sx} ${sy} C ${sx + offset} ${my}, ${tx + offset} ${my}, ${tx} ${ty}`;
      labelPos = { x: (sx + tx) / 2 + offset * 0.65, y: my };
    }

    edgeParts.push(
      drawCurvedPath(d, pal, {
        dashed: e.dashed,
        strong: e.strong,
        markerStart: e.bidirectional ? 'mallard-arrow' : undefined,
        markerEnd: e.directed === false ? 'none' : undefined,
        label: e.label,
        labelPos,
      }),
    );
  }

  const nodeParts = orderedIds.map((id) => {
    const n = nodeMap.get(id)!;
    const b = boxes.get(id)!;
    return drawNodeBox(b.x, b.y, b.w, b.h, n.lines, pal, n.style);
  });

  const body = drawHeaderBanner(banner, pal) + edgeParts.join('') + nodeParts.join('');
  return svgDocument(maxX + 28, maxY + 28, pal, body, diagramKind);
}

function formatMatrixVal(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(3)));
}

export function renderMatrixSvg(ir: MatrixIR, pal: MonochromePalette): string {
  const rows = ir.rows ?? [];
  const cols = ir.cols ?? rows;
  const values = ir.values ?? [];
  const isDsm = ir.kind === 'dsm';

  const cycleCells = new Set<string>();
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < cols.length; j++) {
      const val = values[i]?.[j] ?? 0;
      if (isDsm && j > i && val !== 0) {
        cycleCells.add(`${i}:${j}`);
      }
    }
  }

  const hasCycles = cycleCells.size > 0;
  const rowHeaderW = Math.max(
    72,
    ...rows.map((r) => measureTextWidth(truncateText(r, 20), 11) + 18),
  );
  const cellW = Math.max(
    hasCycles ? 62 : 44,
    ...cols.map((c) => measureTextWidth(truncateText(c, 16), 11) + 14),
  );
  const cellH = hasCycles ? 38 : 30;
  const colHeaderH = 34;
  const originX = 20 + rowHeaderW;
  const originY = 44 + colHeaderH;

  const parts: string[] = [];
  const flags: string[] = [ir.kind.toUpperCase()];
  if (ir.rowStochastic) flags.push('ROW-STOCHASTIC');
  if (ir.symmetric) flags.push('SYMMETRIC');
  parts.push(drawHeaderBanner(`MATRIX [${flags.join(' / ')}]`, pal));

  if (hasCycles) {
    const legendX = originX;
    const badge = drawInvertedBadge(legendX, 10, '[CYCLE]', pal, 9);
    parts.push(badge.svg);
    parts.push(
      `<text x="${legendX + badge.width + 6}" y="22" font-size="10" class="m-sub">upper-triangle feedback</text>`,
    );
  }

  for (let j = 0; j < cols.length; j++) {
    const cx = originX + j * cellW;
    parts.push(
      `<rect x="${cx}" y="${originY - colHeaderH}" width="${cellW}" height="${colHeaderH}" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${cx + cellW / 2}" y="${originY - 12}" text-anchor="middle" font-size="11" font-weight="600" class="m-txt">${escXml(truncateText(cols[j], 16))}</text>`,
    );
  }

  for (let i = 0; i < rows.length; i++) {
    const ry = originY + i * cellH;
    parts.push(
      `<rect x="20" y="${ry}" width="${rowHeaderW}" height="${cellH}" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1"/>`,
    );
    parts.push(
      `<text x="${20 + rowHeaderW - 8}" y="${ry + cellH / 2 + 4}" text-anchor="end" font-size="11" font-weight="600" class="m-txt">${escXml(truncateText(rows[i], 20))}</text>`,
    );

    for (let j = 0; j < cols.length; j++) {
      const cx = originX + j * cellW;
      const val = values[i]?.[j] ?? 0;
      const isCycle = cycleCells.has(`${i}:${j}`);
      if (isCycle) {
        parts.push(
          `<rect x="${cx}" y="${ry}" width="${cellW}" height="${cellH}" fill="url(#mallard-hatch)" stroke="${pal.accent}" stroke-width="1.8"/>`,
        );
        parts.push(
          `<rect x="${cx + 3}" y="${ry + 3}" width="${cellW - 6}" height="${cellH - 6}" fill="none" stroke="${pal.accent}" stroke-width="1" stroke-dasharray="3 2"/>`,
        );
        parts.push(
          `<text x="${cx + cellW / 2}" y="${ry + 16}" text-anchor="middle" font-size="11" font-weight="700" class="m-txt">${escXml(formatMatrixVal(val))}</text>`,
        );
        const bw = measureTextWidth('[CYCLE]', 8) + 10;
        parts.push(drawInvertedBadge(cx + (cellW - bw) / 2, ry + cellH - 17, '[CYCLE]', pal, 8).svg);
      } else {
        const bg = val !== 0 ? pal.surfaceAlt : i === j ? pal.surface : pal.background;
        parts.push(
          `<rect x="${cx}" y="${ry}" width="${cellW}" height="${cellH}" fill="${bg}" stroke="${pal.subtleBorder}" stroke-width="0.9"/>`,
        );
        const textCls = val !== 0 ? 'm-txt' : 'm-sub';
        const fw = val !== 0 ? ' font-weight="600"' : '';
        parts.push(
          `<text x="${cx + cellW / 2}" y="${ry + cellH / 2 + 4}" text-anchor="middle" font-size="11"${fw} class="${textCls}">${escXml(formatMatrixVal(val))}</text>`,
        );
      }
    }
  }

  const totalW = Math.max(240, originX + Math.max(1, cols.length) * cellW + 24);
  const totalH = Math.max(120, originY + Math.max(1, rows.length) * cellH + 24);
  return svgDocument(totalW, totalH, pal, parts.join(''), 'matrix');
}

export function renderDagSvg(ir: DagIR, pal: MonochromePalette): string {
  const mode = ir.mode ?? 'dependency';
  const ivMap = new Map<string, string>();
  for (const iv of ir.interventions ?? []) {
    ivMap.set(iv.variable, `do(${iv.variable}=${String(iv.value)})`);
  }

  const nodes: LayeredNodeInput[] = (ir.nodes ?? []).map((n: NodeSpec) => {
    const label = n.label ?? n.id;
    const lines = [truncateText(label, 30)];
    if (n.attrs?.latent === true) lines.push('latent');
    const doLabel = ivMap.get(n.id);
    const style: NodeBoxStyle = {
      dashed: n.attrs?.latent === true,
      doubleBorder: Boolean(doLabel || n.attrs?.top || n.attrs?.bottom),
      invertedHeader: Boolean(doLabel),
      badge: doLabel ? `[${doLabel}]` : undefined,
    };
    return { id: n.id, lines, style };
  });

  const edges: LayeredEdgeInput[] = (ir.edges ?? []).map((e: EdgeSpec) => {
    const bidir = e.attrs?.confounder === true || e.attrs?.bidirectional === true;
    const lbl = e.label ?? (e.weight !== undefined && e.weight !== 1 ? String(e.weight) : undefined);
    return {
      from: e.from,
      to: e.to,
      label: lbl,
      dashed: bidir ? '4 3' : undefined,
      bidirectional: bidir,
      directed: true,
    };
  });

  const dir: 'LR' | 'TD' =
    mode === 'causal' || ir.keyword?.endsWith('LR') ? 'LR' : 'TD';
  return renderLayeredGraph(nodes, edges, dir, `DAG [${mode.toUpperCase()}]`, 'dag', pal);
}

export function renderGraphSvg(
  ir: GraphIR | GenericNodeLinkIR,
  pal: MonochromePalette,
): string {
  const directed = ir.directed !== false;
  const nodes: LayeredNodeInput[] = (ir.nodes ?? []).map((raw) => {
    const n = typeof raw === 'string' ? { id: raw } : raw;
    return {
      id: n.id,
      lines: [truncateText(n.label ?? n.id, 30)],
      style: {},
    };
  });
  const edges: LayeredEdgeInput[] = [];
  for (const e of ir.edges ?? []) {
    const from = e.from ?? e.source;
    const to = e.to ?? e.target;
    if (!from || !to) continue;
    const lbl = e.label ?? (e.weight !== undefined && e.weight !== 1 ? String(e.weight) : undefined);
    edges.push({ from, to, label: lbl, directed });
  }
  const title = ir.type === 'graph' ? 'GRAPH' : `GRAPH [${ir.type.toUpperCase()}]`;
  return renderLayeredGraph(nodes, edges, 'LR', title, ir.type, pal);
}
