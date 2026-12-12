import type {
  BehaviorTreeIR,
  DagIR,
  GenericNodeLinkIR,
  GraphIR,
  HyperedgeSpec,
  HypergraphIR,
  MallardDocumentIR,
  MatrixIR,
  NodeSpec,
  OpaqueDiagramIR,
  PetriNetIR,
  SearchTreeIR,
  TreeIR,
  WiringBox,
  WiringDiagramIR,
} from '@mallard/core';
import {
  drawCurvedPath,
  drawEdgeLabel,
  drawHeaderBanner,
  drawInvertedBadge,
  drawNodeBox,
  escXml,
  getPalette,
  measureTextWidth,
  svgDocument,
  truncateText,
} from './svg_primitives.ts';
import type { MonochromePalette, Polarity, RectBox } from './svg_primitives.ts';
import { renderBehaviorTreeSvg, renderSearchTreeSvg, renderTreeSvg } from './svg_trees.ts';
import { renderDagSvg, renderGraphSvg, renderMatrixSvg } from './svg_matrix_dag.ts';

export interface RenderSvgOptions {
  polarity?: Polarity;
}

const HEADLESS_SVG_TYPES = new Set([
  'tree',
  'behaviorTree',
  'searchTree',
  'matrix',
  'dag',
  'hypergraph',
  'petriNet',
  'wiringDiagram',
  'graph',
]);

export function isSupportedSvgIr(ir: MallardDocumentIR | null | undefined): boolean {
  if (!ir || typeof ir !== 'object') return false;
  if (HEADLESS_SVG_TYPES.has(ir.type)) return true;
  const generic = ir as GenericNodeLinkIR;
  return Array.isArray(generic.nodes) && Array.isArray(generic.edges);
}

function twoColorHypergraph(
  vertexIds: readonly string[],
  edges: readonly HyperedgeSpec[],
): Map<string, 0 | 1> {
  const adj = new Map<string, Set<string>>();
  for (const v of vertexIds) adj.set(v, new Set());
  for (const e of edges) {
    if ((e.tail?.length ?? 0) > 0 && (e.head?.length ?? 0) > 0) {
      for (const u of e.tail ?? []) {
        for (const v of e.head ?? []) {
          adj.get(u)?.add(v);
          adj.get(v)?.add(u);
        }
      }
    } else {
      const ms = e.members ?? [];
      for (let i = 0; i < ms.length; i++) {
        for (let j = i + 1; j < ms.length; j++) {
          adj.get(ms[i])?.add(ms[j]);
          adj.get(ms[j])?.add(ms[i]);
        }
      }
    }
  }
  const side = new Map<string, 0 | 1>();
  for (const start of vertexIds) {
    if (side.has(start)) continue;
    side.set(start, 0);
    const q = [start];
    for (let head = 0; head < q.length; head++) {
      const u = q[head];
      const su = side.get(u)!;
      for (const v of adj.get(u) ?? []) {
        if (!side.has(v)) {
          side.set(v, su === 0 ? 1 : 0);
          q.push(v);
        }
      }
    }
  }
  return side;
}

function renderHypergraphSvg(ir: HypergraphIR, pal: MonochromePalette): string {
  const mode = ir.mode ?? 'undirected';
  const vertices: NodeSpec[] = (ir.vertices ?? []).map((v) =>
    typeof v === 'string' ? { id: v } : v,
  );
  const vIds = vertices.map((v) => v.id);
  const vMap = new Map(vertices.map((v) => [v.id, v]));
  for (const e of ir.edges ?? []) {
    for (const id of [...(e.members ?? []), ...(e.tail ?? []), ...(e.head ?? [])]) {
      if (!vMap.has(id)) {
        const spec = { id };
        vMap.set(id, spec);
        vertices.push(spec);
        vIds.push(id);
      }
    }
  }

  const boxes = new Map<string, RectBox>();
  const sizes = new Map<string, { w: number; h: number }>();
  for (const v of vertices) {
    const label = truncateText(v.label ?? v.id, 28);
    sizes.set(v.id, {
      w: Math.max(88, measureTextWidth(label, 12) + 26),
      h: 40,
    });
  }

  let maxX = 240;
  let maxY = 140;

  if (mode === 'bipartite' || mode === 'factorGraph') {
    const part = new Map<string, 0 | 1>();
    if (mode === 'factorGraph' && vertices.some((v) => v.attrs?.kind === 'factor')) {
      for (const v of vertices) {
        part.set(v.id, v.attrs?.kind === 'factor' ? 1 : 0);
      }
    } else {
      const colored = twoColorHypergraph(vIds, ir.edges ?? []);
      for (const [id, c] of colored) part.set(id, c);
    }
    const leftIds = vIds.filter((id) => part.get(id) === 0);
    const rightIds = vIds.filter((id) => part.get(id) === 1);
    const col0W = Math.max(96, ...leftIds.map((id) => sizes.get(id)!.w));
    const col1X = 48 + col0W + 110;
    let y0 = 56;
    for (const id of leftIds) {
      const sz = sizes.get(id)!;
      boxes.set(id, { x: 40 + (col0W - sz.w) / 2, y: y0, w: sz.w, h: sz.h });
      maxX = Math.max(maxX, 40 + col0W);
      maxY = Math.max(maxY, y0 + sz.h);
      y0 += sz.h + 28;
    }
    let y1 = 56;
    for (const id of rightIds) {
      const sz = sizes.get(id)!;
      boxes.set(id, { x: col1X, y: y1, w: sz.w, h: sz.h });
      maxX = Math.max(maxX, col1X + sz.w);
      maxY = Math.max(maxY, y1 + sz.h);
      y1 += sz.h + 28;
    }
  } else {
    const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(Math.max(1, vertices.length)))));
    let curX = 44;
    let curY = 64;
    let rowMaxH = 40;
    vertices.forEach((v, idx) => {
      const sz = sizes.get(v.id)!;
      if (idx > 0 && idx % cols === 0) {
        curX = 44;
        curY += rowMaxH + 74;
        rowMaxH = 40;
      }
      boxes.set(v.id, { x: curX, y: curY, w: sz.w, h: sz.h });
      maxX = Math.max(maxX, curX + sz.w);
      maxY = Math.max(maxY, curY + sz.h);
      rowMaxH = Math.max(rowMaxH, sz.h);
      curX += sz.w + 54;
    });
  }

  const dashCycle = ['6 3', '2 3', '8 3 2 3', 'none'];
  const edgeParts: string[] = [];
  (ir.edges ?? []).forEach((edge, idx) => {
    const members = [
      ...(edge.members ?? []),
      ...(edge.tail ?? []),
      ...(edge.head ?? []),
    ].filter((id) => boxes.has(id));
    if (members.length === 0) return;

    const memberBoxes = members.map((id) => boxes.get(id)!);
    if ((mode === 'bipartite' || mode === 'factorGraph') && memberBoxes.length === 2) {
      const [b0, b1] = memberBoxes;
      const sx = b0.x < b1.x ? b0.x + b0.w : b0.x + b0.w / 2;
      const sy = b0.y + b0.h / 2;
      const tx = b0.x < b1.x ? b1.x : b1.x + b1.w / 2;
      const ty = b1.y + b1.h / 2;
      const mx = (sx + tx) / 2;
      edgeParts.push(
        drawCurvedPath(`M ${sx} ${sy} C ${mx} ${sy}, ${mx} ${ty}, ${tx} ${ty}`, pal, {
          markerEnd: 'none',
          label: edge.label ?? edge.id,
          labelPos: { x: mx, y: (sy + ty) / 2 },
        }),
      );
      return;
    }

    const pad = 14 + (idx % 4) * 7;
    const minBX = Math.min(...memberBoxes.map((b) => b.x)) - pad;
    const minBY = Math.min(...memberBoxes.map((b) => b.y)) - pad;
    const maxBX = Math.max(...memberBoxes.map((b) => b.x + b.w)) + pad;
    const maxBY = Math.max(...memberBoxes.map((b) => b.y + b.h)) + pad;
    maxX = Math.max(maxX, maxBX + 16);
    maxY = Math.max(maxY, maxBY + 22);

    const dash = dashCycle[idx % dashCycle.length];
    const dashAttr = dash === 'none' ? '' : ` stroke-dasharray="${dash}"`;
    edgeParts.push(
      `<rect x="${minBX}" y="${minBY}" width="${maxBX - minBX}" height="${maxBY - minBY}" rx="16" fill="${pal.surface}" fill-opacity="0.28" stroke="${pal.border}" stroke-width="1.3"${dashAttr}/>`,
    );

    const isDir =
      mode === 'directed' ||
      (edge.members === undefined && ((edge.tail?.length ?? 0) > 0 || (edge.head?.length ?? 0) > 0));
    const edgeTitle = edge.label ?? edge.id;
    const hubX = (minBX + maxBX) / 2;
    const hubY = isDir ? (minBY + maxBY) / 2 : minBY - 2;

    if (isDir) {
      const hw = Math.max(46, measureTextWidth(truncateText(edgeTitle, 20), 10) + 16);
      edgeParts.push(
        `<rect x="${hubX - hw / 2}" y="${hubY - 11}" width="${hw}" height="22" rx="11" fill="${pal.background}" stroke="${pal.accent}" stroke-width="1.4"/>`,
      );
      edgeParts.push(
        `<text x="${hubX}" y="${hubY + 3.5}" text-anchor="middle" font-size="10" font-weight="600" class="m-txt">${escXml(truncateText(edgeTitle, 20))}</text>`,
      );
      for (const tId of edge.tail ?? []) {
        const tb = boxes.get(tId);
        if (!tb) continue;
        edgeParts.push(
          drawCurvedPath(`M ${tb.x + tb.w / 2} ${tb.y + tb.h / 2} L ${hubX} ${hubY}`, pal, {}),
        );
      }
      for (const hId of edge.head ?? []) {
        const hb = boxes.get(hId);
        if (!hb) continue;
        edgeParts.push(
          drawCurvedPath(`M ${hubX} ${hubY} L ${hb.x + hb.w / 2} ${hb.y + hb.h / 2}`, pal, {}),
        );
      }
    } else {
      edgeParts.push(drawEdgeLabel(hubX, hubY, edgeTitle, pal));
    }
  });

  const nodeParts = vertices.map((v) => {
    const b = boxes.get(v.id)!;
    const isFactor = mode === 'factorGraph' && v.attrs?.kind === 'factor';
    const label = truncateText(v.label ?? v.id, 28);
    return drawNodeBox(b.x, b.y, b.w, b.h, [label], pal, {
      doubleBorder: isFactor,
      invertedHeader: isFactor,
    });
  });

  const body =
    drawHeaderBanner(`HYPERGRAPH [${mode.toUpperCase()}]`, pal) +
    edgeParts.join('') +
    nodeParts.join('');
  return svgDocument(maxX + 24, maxY + 24, pal, body, 'hypergraph');
}

function renderPetriNetSvg(ir: PetriNetIR, pal: MonochromePalette): string {
  const placeIds = ir.places.map((p) => p.id);
  const transIds = ir.transitions.map((t) => t.id);
  const placeMap = new Map(ir.places.map((p) => [p.id, p]));
  const transMap = new Map(ir.transitions.map((t) => [t.id, t]));
  const allIds = [...placeIds, ...transIds];

  if (allIds.length === 0) {
    return svgDocument(
      200,
      110,
      pal,
      drawHeaderBanner('PETRI NET', pal) +
        drawNodeBox(24, 44, 150, 42, ['(empty petri net)'], pal, { dashed: true }),
      'petriNet',
    );
  }

  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const id of allIds) {
    adj.set(id, []);
    inDeg.set(id, 0);
  }
  for (const a of ir.arcs) {
    if (!adj.has(a.from) || !adj.has(a.to) || a.from === a.to) continue;
    adj.get(a.from)!.push(a.to);
    inDeg.set(a.to, (inDeg.get(a.to) ?? 0) + 1);
  }

  const layerOf = new Map<string, number>();
  const visited = new Set<string>();
  const queue = allIds.filter((id) => (inDeg.get(id) ?? 0) === 0);
  for (const id of queue) layerOf.set(id, 0);

  while (visited.size < allIds.length) {
    if (queue.length === 0) {
      const seed = allIds.find((id) => !visited.has(id));
      if (!seed) break;
      if (!layerOf.has(seed)) layerOf.set(seed, 0);
      queue.push(seed);
    }
    const u = queue.shift()!;
    if (visited.has(u)) continue;
    visited.add(u);
    const lu = layerOf.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      if (!visited.has(v)) layerOf.set(v, Math.max(layerOf.get(v) ?? 0, lu + 1));
      const d = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, d);
      if (d <= 0 && !visited.has(v)) queue.push(v);
    }
  }

  const layers = new Map<number, string[]>();
  let maxLayer = 0;
  for (const id of allIds) {
    const l = layerOf.get(id) ?? 0;
    maxLayer = Math.max(maxLayer, l);
    if (!layers.has(l)) layers.set(l, []);
    layers.get(l)!.push(id);
  }

  const boxes = new Map<string, RectBox & { isPlace: boolean }>();
  let curX = 48;
  let maxX = 240;
  let maxY = 160;
  for (let l = 0; l <= maxLayer; l++) {
    const col = layers.get(l) ?? [];
    let colMaxW = 60;
    for (const id of col) {
      const t = transMap.get(id);
      if (t) {
        const w =
          t.gate === 'human'
            ? Math.max(96, measureTextWidth(truncateText(t.label ?? t.id, 24), 11) + 24)
            : 28;
        colMaxW = Math.max(colMaxW, w);
      } else {
        colMaxW = Math.max(colMaxW, 56);
      }
    }
    let curY = 58;
    for (const id of col) {
      const p = placeMap.get(id);
      if (p) {
        const r = 24;
        const x = curX + (colMaxW - r * 2) / 2;
        boxes.set(id, { x, y: curY, w: r * 2, h: r * 2, isPlace: true });
        maxX = Math.max(maxX, x + r * 2 + 24);
        maxY = Math.max(maxY, curY + r * 2 + 26);
        curY += r * 2 + 54;
      } else {
        const t = transMap.get(id)!;
        const isHuman = t.gate === 'human';
        const w = isHuman
          ? Math.max(96, measureTextWidth(truncateText(t.label ?? t.id, 24), 11) + 24)
          : 26;
        const h = isHuman ? 46 : 56;
        const x = curX + (colMaxW - w) / 2;
        boxes.set(id, { x, y: curY, w, h, isPlace: false });
        maxX = Math.max(maxX, x + w + 24);
        maxY = Math.max(maxY, curY + h + 26);
        curY += h + 50;
      }
    }
    curX += colMaxW + 84;
  }

  const pairSeen = new Map<string, number>();
  const arcParts: string[] = [];
  for (const arc of ir.arcs) {
    const a = boxes.get(arc.from);
    const b = boxes.get(arc.to);
    if (!a || !b) continue;
    if (arc.from === arc.to) {
      const lx = a.x + a.w / 2;
      const ly = a.y;
      const topY = ly - 32;
      const d = `M ${lx + 8} ${ly} C ${lx + 24} ${topY}, ${lx - 24} ${topY}, ${lx - 8} ${ly}`;
      arcParts.push(
        drawCurvedPath(d, pal, {
          dashed: arc.inhibitor ? '5 3' : undefined,
          markerEnd: arc.inhibitor ? 'mallard-inhibitor' : 'mallard-arrow',
          label: (arc.weight ?? 1) !== 1 ? String(arc.weight) : undefined,
          labelPos: { x: lx, y: topY - 4 },
        }),
      );
      continue;
    }
    const cx1 = a.x + a.w / 2;
    const cy1 = a.y + a.h / 2;
    const cx2 = b.x + b.w / 2;
    const cy2 = b.y + b.h / 2;
    const dx = cx2 - cx1;
    const dy = cy2 - cy1;
    const len = Math.hypot(dx, dy) || 1;
    const ux = dx / len;
    const uy = dy / len;

    const clipDist = (box: RectBox & { isPlace: boolean }, dirX: number, dirY: number): number => {
      if (box.isPlace) return box.w / 2;
      const rx = box.w / 2;
      const ry = box.h / 2;
      const tx = Math.abs(dirX) > 1e-6 ? rx / Math.abs(dirX) : 1e9;
      const ty = Math.abs(dirY) > 1e-6 ? ry / Math.abs(dirY) : 1e9;
      return Math.min(tx, ty);
    };

    const sx = cx1 + ux * clipDist(a, ux, uy);
    const sy = cy1 + uy * clipDist(a, ux, uy);
    const tx = cx2 - ux * clipDist(b, -ux, -uy);
    const ty = cy2 - uy * clipDist(b, -ux, -uy);

    const key = [arc.from, arc.to].sort().join('--');
    const seenIdx = pairSeen.get(key) ?? 0;
    pairSeen.set(key, seenIdx + 1);
    const isBack = (layerOf.get(arc.from) ?? 0) >= (layerOf.get(arc.to) ?? 0);
    const curve = (isBack ? 34 : 0) + seenIdx * 24;
    const nx = -uy;
    const ny = ux;
    const ctrlX = (sx + tx) / 2 + nx * curve;
    const ctrlY = (sy + ty) / 2 + ny * curve;
    maxX = Math.max(maxX, ctrlX + 24);
    maxY = Math.max(maxY, ctrlY + 24);

    const d = curve === 0 ? `M ${sx} ${sy} L ${tx} ${ty}` : `M ${sx} ${sy} Q ${ctrlX} ${ctrlY} ${tx} ${ty}`;
    const weightLbl =
      arc.inhibitor && (!arc.weight || arc.weight === 1)
        ? 'o-->'
        : (arc.weight ?? 1) !== 1
          ? String(arc.weight)
          : undefined;
    arcParts.push(
      drawCurvedPath(d, pal, {
        dashed: arc.inhibitor ? '5 3' : undefined,
        markerEnd: arc.inhibitor ? 'mallard-inhibitor' : 'mallard-arrow',
        label: weightLbl,
        labelPos: { x: (sx + 2 * ctrlX + tx) / 4, y: (sy + 2 * ctrlY + ty) / 4 },
      }),
    );
  }

  const placeParts = ir.places.map((p) => {
    const b = boxes.get(p.id)!;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const tokens = Math.max(0, Math.floor(p.tokens ?? 0));
    const parts: string[] = [
      `<circle cx="${cx}" cy="${cy}" r="${b.w / 2}" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1.5"/>`,
    ];
    if (tokens === 1) {
      parts.push(`<circle cx="${cx}" cy="${cy}" r="3.5" fill="${pal.accent}"/>`);
    } else if (tokens === 2) {
      parts.push(`<circle cx="${cx - 6}" cy="${cy}" r="3" fill="${pal.accent}"/>`);
      parts.push(`<circle cx="${cx + 6}" cy="${cy}" r="3" fill="${pal.accent}"/>`);
    } else if (tokens === 3) {
      parts.push(`<circle cx="${cx}" cy="${cy - 6}" r="2.8" fill="${pal.accent}"/>`);
      parts.push(`<circle cx="${cx - 6}" cy="${cy + 5}" r="2.8" fill="${pal.accent}"/>`);
      parts.push(`<circle cx="${cx + 6}" cy="${cy + 5}" r="2.8" fill="${pal.accent}"/>`);
    } else if (tokens === 4) {
      for (const dx of [-5.5, 5.5]) {
        for (const dy of [-5.5, 5.5]) {
          parts.push(`<circle cx="${cx + dx}" cy="${cy + dy}" r="2.6" fill="${pal.accent}"/>`);
        }
      }
    } else if (tokens > 4) {
      parts.push(
        `<text x="${cx}" y="${cy + 4}" text-anchor="middle" font-size="11" font-weight="700" class="m-txt">${tokens}</text>`,
      );
    }
    const lbl = truncateText(p.label ?? p.id, 24);
    parts.push(
      `<text x="${cx}" y="${b.y + b.h + 15}" text-anchor="middle" font-size="11" class="m-txt">${escXml(lbl)}</text>`,
    );
    return `<g>${parts.join('')}</g>`;
  });

  const transParts = ir.transitions.map((t) => {
    const b = boxes.get(t.id)!;
    const lbl = truncateText(t.label ?? t.id, 24);
    if (t.gate === 'human') {
      return drawNodeBox(b.x, b.y, b.w, b.h, [lbl], pal, {
        doubleBorder: true,
        invertedHeader: true,
        badge: '[HUMAN]',
      });
    }
    return [
      `<g>`,
      `<rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="2" fill="${pal.accent}" stroke="${pal.accent}" stroke-width="1.2"/>`,
      `<text x="${b.x + b.w / 2}" y="${b.y + b.h + 15}" text-anchor="middle" font-size="11" class="m-txt">${escXml(lbl)}</text>`,
      `</g>`,
    ].join('');
  });

  const body =
    drawHeaderBanner('PETRI NET', pal) +
    arcParts.join('') +
    placeParts.join('') +
    transParts.join('');
  return svgDocument(maxX + 20, maxY + 20, pal, body, 'petriNet');
}

function renderWiringDiagramSvg(ir: WiringDiagramIR, pal: MonochromePalette): string {
  const boxesIn = ir.boxes ?? [];
  if (boxesIn.length === 0) {
    return svgDocument(
      200,
      110,
      pal,
      drawHeaderBanner('WIRING DIAGRAM', pal) +
        drawNodeBox(24, 44, 150, 42, ['(empty wiring)'], pal, { dashed: true }),
      'wiringDiagram',
    );
  }

  const boxIds = boxesIn.map((b) => b.id);
  const boxMap = new Map<string, WiringBox>(boxesIn.map((b) => [b.id, b]));
  const adj = new Map<string, string[]>();
  const inDeg = new Map<string, number>();
  for (const id of boxIds) {
    adj.set(id, []);
    inDeg.set(id, 0);
  }
  for (const w of ir.wires ?? []) {
    if (w.trace) continue;
    const fb = w.from.split('.')[0];
    const tb = w.to.split('.')[0];
    if (fb && tb && fb !== tb && adj.has(fb) && adj.has(tb)) {
      adj.get(fb)!.push(tb);
      inDeg.set(tb, (inDeg.get(tb) ?? 0) + 1);
    }
  }

  const colOf = new Map<string, number>();
  const visited = new Set<string>();
  const q = boxIds.filter((id) => (inDeg.get(id) ?? 0) === 0);
  for (const id of q) colOf.set(id, 0);
  while (visited.size < boxIds.length) {
    if (q.length === 0) {
      const seed = boxIds.find((id) => !visited.has(id));
      if (!seed) break;
      if (!colOf.has(seed)) colOf.set(seed, 0);
      q.push(seed);
    }
    const u = q.shift()!;
    if (visited.has(u)) continue;
    visited.add(u);
    const cu = colOf.get(u) ?? 0;
    for (const v of adj.get(u) ?? []) {
      if (!visited.has(v)) colOf.set(v, Math.max(colOf.get(v) ?? 0, cu + 1));
      const d = (inDeg.get(v) ?? 0) - 1;
      inDeg.set(v, d);
      if (d <= 0 && !visited.has(v)) q.push(v);
    }
  }

  const cols = new Map<number, string[]>();
  let maxCol = 0;
  for (const id of boxIds) {
    const c = colOf.get(id) ?? 0;
    maxCol = Math.max(maxCol, c);
    if (!cols.has(c)) cols.set(c, []);
    cols.get(c)!.push(id);
  }

  const boxRects = new Map<string, RectBox>();
  const portAnchors = new Map<string, { x: number; y: number }>();
  let curX = 28;
  let maxX = 240;
  let maxY = 160;

  for (let c = 0; c <= maxCol; c++) {
    const ids = cols.get(c) ?? [];
    const widths = ids.map((id) => {
      const b = boxMap.get(id)!;
      const inW = Math.max(0, ...b.inputs.map((p) => measureTextWidth(`${p.name}: ${p.type}`, 10)));
      const outW = Math.max(0, ...b.outputs.map((p) => measureTextWidth(`${p.name}: ${p.type}`, 10)));
      const titleW = measureTextWidth(b.label ?? b.id, 12) + 28;
      return Math.max(150, titleW, inW + outW + 38);
    });
    const colW = Math.max(150, ...widths);
    let curY = 48;
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      const b = boxMap.get(id)!;
      const rows = Math.max(1, b.inputs.length, b.outputs.length);
      const h = 32 + rows * 24 + 8;
      const w = widths[i];
      const x = curX + (colW - w) / 2;
      boxRects.set(id, { x, y: curY, w, h });
      b.inputs.forEach((p, idx) => {
        portAnchors.set(`${id}.${p.name}`, { x, y: curY + 42 + idx * 24 });
      });
      b.outputs.forEach((p, idx) => {
        portAnchors.set(`${id}.${p.name}`, { x: x + w, y: curY + 42 + idx * 24 });
      });
      maxX = Math.max(maxX, x + w);
      maxY = Math.max(maxY, curY + h);
      curY += h + 32;
    }
    curX += colW + 86;
  }

  const boxParts = boxesIn.map((b) => {
    const r = boxRects.get(b.id)!;
    const parts: string[] = [
      `<rect x="${r.x}" y="${r.y}" width="${r.w}" height="${r.h}" rx="5" fill="${pal.surface}" stroke="${pal.border}" stroke-width="1.4"/>`,
      `<line x1="${r.x}" y1="${r.y + 28}" x2="${r.x + r.w}" y2="${r.y + 28}" stroke="${pal.subtleBorder}" stroke-width="1"/>`,
      `<text x="${r.x + r.w / 2}" y="${r.y + 19}" text-anchor="middle" font-size="12" font-weight="600" class="m-txt">${escXml(truncateText(b.label ?? b.id, 28))}</text>`,
    ];
    b.inputs.forEach((p, idx) => {
      const py = r.y + 42 + idx * 24;
      parts.push(
        `<rect x="${r.x - 3.5}" y="${py - 3.5}" width="7" height="7" fill="${pal.background}" stroke="${pal.accent}" stroke-width="1.3"/>`,
        `<text x="${r.x + 8}" y="${py + 3.5}" text-anchor="start" font-size="10" class="m-sub">${escXml(`${p.name}: ${p.type}`)}</text>`,
      );
    });
    b.outputs.forEach((p, idx) => {
      const py = r.y + 42 + idx * 24;
      parts.push(
        `<rect x="${r.x + r.w - 3.5}" y="${py - 3.5}" width="7" height="7" fill="${pal.accent}" stroke="${pal.accent}" stroke-width="1.3"/>`,
        `<text x="${r.x + r.w - 8}" y="${py + 3.5}" text-anchor="end" font-size="10" class="m-sub">${escXml(`${p.name}: ${p.type}`)}</text>`,
      );
    });
    return `<g>${parts.join('')}</g>`;
  });

  const wireParts: string[] = [];
  let traceCount = 0;
  const baseLoopY = maxY + 28;
  for (const w of ir.wires ?? []) {
    const p1 = portAnchors.get(w.from);
    const p2 = portAnchors.get(w.to);
    if (!p1 || !p2) continue;
    const isTrace = w.trace === true || p1.x >= p2.x;
    if (isTrace) {
      const loopY = baseLoopY + traceCount * 28;
      traceCount++;
      const d = `M ${p1.x} ${p1.y} C ${p1.x + 36} ${p1.y}, ${p1.x + 36} ${loopY}, ${(p1.x + p2.x) / 2} ${loopY} C ${p2.x - 36} ${loopY}, ${p2.x - 36} ${p2.y}, ${p2.x} ${p2.y}`;
      const lbl = w.label ? `[TRACE] ${w.label}` : '[TRACE]';
      wireParts.push(
        drawCurvedPath(d, pal, {
          dashed: '5 3',
          label: lbl,
          labelPos: { x: (p1.x + p2.x) / 2, y: loopY },
        }),
      );
      maxX = Math.max(maxX, p1.x + 42);
      maxY = Math.max(maxY, loopY + 18);
    } else {
      const mx = (p1.x + p2.x) / 2;
      const d = `M ${p1.x} ${p1.y} C ${mx} ${p1.y}, ${mx} ${p2.y}, ${p2.x} ${p2.y}`;
      wireParts.push(
        drawCurvedPath(d, pal, {
          label: w.label,
          labelPos: { x: mx, y: (p1.y + p2.y) / 2 },
        }),
      );
    }
  }

  const body =
    drawHeaderBanner('WIRING DIAGRAM', pal) + boxParts.join('') + wireParts.join('');
  return svgDocument(maxX + 28, maxY + 24, pal, body, 'wiringDiagram');
}

function renderOpaqueSvg(ir: OpaqueDiagramIR, pal: MonochromePalette): string {
  const preview = (ir.source ?? '').split('\n').slice(0, 6);
  const w = Math.max(240, ...preview.map((l) => measureTextWidth(truncateText(l, 48), 11) + 40));
  const h = 64 + Math.max(1, preview.length) * 16;
  const parts: string[] = [
    drawHeaderBanner(`OPAQUE [${ir.keyword || 'unknown'}]`, pal),
    `<rect x="16" y="34" width="${w}" height="${h - 46}" rx="5" fill="${pal.surface}" stroke="${pal.border}" stroke-dasharray="4 3"/>`,
  ];
  preview.forEach((line, idx) => {
    parts.push(
      `<text x="28" y="${54 + idx * 16}" font-size="11" class="m-sub">${escXml(truncateText(line, 48))}</text>`,
    );
  });
  return svgDocument(w + 32, h, pal, parts.join(''), 'opaque');
}

/**
 * Render any Mallard topology IR (`tree`, `behaviorTree`, `searchTree`, `matrix`, `dag`,
 * `hypergraph`, `petriNet`, `wiringDiagram`, `graph`) to a deterministic, strictly monochrome
 * (`chroma = 0`), script-free, offline SVG string.
 */
export function renderSvg(ir: MallardDocumentIR, opts: RenderSvgOptions = {}): string {
  const pal = getPalette(opts.polarity ?? 'light');
  switch (ir.type) {
    case 'tree':
      return renderTreeSvg(ir as TreeIR, pal);
    case 'behaviorTree':
      return renderBehaviorTreeSvg(ir as BehaviorTreeIR, pal);
    case 'searchTree':
      return renderSearchTreeSvg(ir as SearchTreeIR, pal);
    case 'matrix':
      return renderMatrixSvg(ir as MatrixIR, pal);
    case 'dag':
      return renderDagSvg(ir as DagIR, pal);
    case 'hypergraph':
      return renderHypergraphSvg(ir as HypergraphIR, pal);
    case 'petriNet':
      return renderPetriNetSvg(ir as PetriNetIR, pal);
    case 'wiringDiagram':
      return renderWiringDiagramSvg(ir as WiringDiagramIR, pal);
    case 'graph':
      return renderGraphSvg(ir as GraphIR, pal);
    case 'opaque':
      return renderOpaqueSvg(ir as OpaqueDiagramIR, pal);
    default: {
      const generic = ir as GenericNodeLinkIR;
      if (Array.isArray(generic.nodes) && Array.isArray(generic.edges)) {
        return renderGraphSvg(generic, pal);
      }
      throw new Error(`Unsupported IR type for headless SVG rendering: ${String(ir.type)}`);
    }
  }
}
