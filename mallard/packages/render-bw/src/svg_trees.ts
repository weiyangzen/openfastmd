import type {
  BehaviorNode,
  BehaviorTreeIR,
  SearchNode,
  SearchTreeIR,
  TreeIR,
  TreeNode,
} from '@mallard/core';
import {
  drawCurvedPath,
  drawHeaderBanner,
  drawNodeBox,
  measureTextWidth,
  svgDocument,
  truncateText,
} from './svg_primitives.ts';
import type { MonochromePalette, NodeBoxStyle, RectBox } from './svg_primitives.ts';

interface TreeLayoutSpec<T> {
  id: string;
  lines: string[];
  style: NodeBoxStyle;
  children: readonly T[];
  edgeStrong?: boolean;
  edgeDashed?: string;
}

interface PlacedTreeNode<T> extends RectBox {
  spec: TreeLayoutSpec<T>;
  depth: number;
  children: PlacedTreeNode<T>[];
}

function buildTreeLayout<T extends object>(
  roots: readonly T[],
  getSpec: (node: T) => TreeLayoutSpec<T>,
  startX = 24,
  startY = 44,
): {
  placed: PlacedTreeNode<T>[];
  boxes: Map<string, RectBox>;
  maxX: number;
  maxY: number;
} {
  const hGap = 24;
  const vGap = 44;
  const seen = new Set<T>();
  const depthHeights = new Map<number, number>();

  interface MeasureNode {
    spec: TreeLayoutSpec<T>;
    w: number;
    h: number;
    subtreeW: number;
    depth: number;
    children: MeasureNode[];
  }

  const measure = (node: T, depth: number): MeasureNode | null => {
    if (seen.has(node)) return null;
    seen.add(node);
    const spec = getSpec(node);
    const badgeW = spec.style.badge ? measureTextWidth(spec.style.badge, 9) + 32 : 0;
    const textW = Math.max(
      96,
      badgeW,
      ...spec.lines.map((l, idx) => measureTextWidth(l, idx === 0 ? 12 : 10) + 26),
    );
    const h = Math.max(42, spec.lines.length * 15 + 18);
    depthHeights.set(depth, Math.max(depthHeights.get(depth) ?? 0, h));

    const children: MeasureNode[] = [];
    for (const ch of spec.children) {
      const m = measure(ch, depth + 1);
      if (m) children.push(m);
    }
    const childrenTotalW =
      children.length === 0
        ? 0
        : children.reduce((acc, c) => acc + c.subtreeW, 0) + (children.length - 1) * hGap;
    const subtreeW = Math.max(textW, childrenTotalW);
    return { spec, w: textW, h, subtreeW, depth, children };
  };

  const measuredRoots: MeasureNode[] = [];
  for (const r of roots) {
    const m = measure(r, 0);
    if (m) measuredRoots.push(m);
  }

  const depthY = new Map<number, number>();
  let curY = startY;
  const maxDepth = Math.max(0, ...depthHeights.keys());
  for (let d = 0; d <= maxDepth; d++) {
    depthY.set(d, curY);
    curY += (depthHeights.get(d) ?? 44) + vGap;
  }

  const boxes = new Map<string, RectBox>();
  let maxX = startX + 120;
  let maxY = startY + 60;

  const place = (m: MeasureNode, leftX: number): PlacedTreeNode<T> => {
    const x = leftX + (m.subtreeW - m.w) / 2;
    const y = depthY.get(m.depth) ?? startY;
    const box: RectBox = { x, y, w: m.w, h: m.h };
    if (!boxes.has(m.spec.id)) boxes.set(m.spec.id, box);
    maxX = Math.max(maxX, x + m.w);
    maxY = Math.max(maxY, y + m.h);

    const childrenTotalW =
      m.children.length === 0
        ? 0
        : m.children.reduce((acc, c) => acc + c.subtreeW, 0) + (m.children.length - 1) * hGap;
    let childX = leftX + Math.max(0, (m.subtreeW - childrenTotalW) / 2);
    const placedChildren: PlacedTreeNode<T>[] = [];
    for (const ch of m.children) {
      placedChildren.push(place(ch, childX));
      childX += ch.subtreeW + hGap;
    }
    return {
      spec: m.spec,
      x,
      y,
      w: m.w,
      h: m.h,
      depth: m.depth,
      children: placedChildren,
    };
  };

  const placed: PlacedTreeNode<T>[] = [];
  let rootX = startX;
  for (const m of measuredRoots) {
    placed.push(place(m, rootX));
    rootX += m.subtreeW + 36;
  }
  return { placed, boxes, maxX, maxY };
}

function renderPlacedTree<T>(roots: readonly PlacedTreeNode<T>[], pal: MonochromePalette): string {
  const edges: string[] = [];
  const nodes: string[] = [];

  const visit = (n: PlacedTreeNode<T>): void => {
    const sx = n.x + n.w / 2;
    const sy = n.y + n.h;
    for (const ch of n.children) {
      const tx = ch.x + ch.w / 2;
      const ty = ch.y;
      const midY = (sy + ty) / 2;
      const d = `M ${sx} ${sy} C ${sx} ${midY}, ${tx} ${midY}, ${tx} ${ty}`;
      edges.push(
        drawCurvedPath(d, pal, {
          strong: ch.spec.edgeStrong,
          dashed: ch.spec.edgeDashed,
        }),
      );
      visit(ch);
    }
    nodes.push(drawNodeBox(n.x, n.y, n.w, n.h, n.spec.lines, pal, n.spec.style));
  };

  for (const r of roots) visit(r);
  return edges.join('') + nodes.join('');
}

function formatNum(v: number): string {
  return Number.isInteger(v) ? String(v) : String(Number(v.toFixed(3)));
}

export function renderTreeSvg(ir: TreeIR, pal: MonochromePalette): string {
  const roots = Array.isArray(ir.root) ? ir.root : [ir.root];
  const mode = ir.mode ?? 'ordered';
  const banner = `TREE [${mode.toUpperCase()}${ir.forest ? ' / FOREST' : ''}]`;

  const layout = buildTreeLayout<TreeNode>(roots, (node) => {
    const label = node.label !== undefined && node.label !== '' ? node.label : node.id;
    const lines: string[] = [truncateText(label, 34)];
    const style: NodeBoxStyle = {};
    const attrs = node.attrs ?? {};

    if (typeof attrs.digest === 'string') {
      const shortDigest = attrs.digest.length > 18 ? `${attrs.digest.slice(0, 18)}..` : attrs.digest;
      lines.push(shortDigest);
    }
    if (attrs.verified === true) {
      style.badge = '[VERIFIED]';
      style.doubleBorder = true;
    } else if (attrs.verified === false) {
      style.badge = '[TAMPERED]';
      style.doubleBorder = true;
      style.hatched = true;
    }
    if (attrs.terminal === true) {
      style.badge = '[TERM]';
      style.doubleBorder = true;
    }
    if (attrs.height !== undefined) {
      lines.push(`h=${String(attrs.height)}`);
    }
    if (attrs.collapsed === true) {
      style.badge = style.badge ? `${style.badge}[+]` : '[+]';
      style.dashed = true;
    }
    return {
      id: node.id,
      lines,
      style,
      children: node.children ?? [],
    };
  });

  let maxX = layout.maxX;
  let maxY = layout.maxY;
  const extraParts: string[] = [];
  const extraEdges = ir.extraEdges ?? [];
  extraEdges.forEach((edge, idx) => {
    const fromBox = layout.boxes.get(edge.from);
    const toBox = layout.boxes.get(edge.to);
    if (!fromBox || !toBox) return;
    const sx = fromBox.x + fromBox.w;
    const yOff = edge.from === edge.to ? 12 : 0;
    const sy = fromBox.y + fromBox.h / 2 - yOff;
    const tx = toBox.x + toBox.w;
    const ty = toBox.y + toBox.h / 2 + yOff;
    const laneX = Math.max(sx, tx, layout.maxX) + 34 + idx * 34;
    const midY = (sy + ty) / 2;
    const dash = edge.kind === 'back' ? '5 3' : edge.kind === 'cross' ? '2 3' : '7 3 2 3';
    const d = `M ${sx} ${sy} C ${laneX} ${sy - yOff}, ${laneX} ${ty + yOff}, ${tx} ${ty}`;
    const labelText = edge.label ? `[${edge.kind}] ${edge.label}` : `[${edge.kind}]`;
    const labelW = measureTextWidth(labelText, 10) + 12;
    const labelX = laneX - 6;
    extraParts.push(
      drawCurvedPath(d, pal, {
        dashed: dash,
        label: labelText,
        labelPos: { x: labelX, y: midY },
      }),
    );
    maxX = Math.max(maxX, labelX + labelW / 2 + 16);
    maxY = Math.max(maxY, sy + 16, ty + 16);
  });

  const body =
    drawHeaderBanner(banner, pal) +
    renderPlacedTree(layout.placed, pal) +
    extraParts.join('');
  return svgDocument(maxX + 24, maxY + 24, pal, body, 'tree');
}

const BT_OP_SYMBOL: Readonly<Record<string, string>> = {
  seq: '->',
  fallback: '?',
  reactiveSeq: '->*',
  reactiveFallback: '?*',
  retry: 'retry',
  timeout: 'timeout',
  inverter: 'not',
  guard: 'guard',
  humanGate: 'humanGate',
  act: 'act',
  cond: 'cond',
};

export function renderBehaviorTreeSvg(ir: BehaviorTreeIR, pal: MonochromePalette): string {
  const layout = buildTreeLayout<BehaviorNode>([ir.root], (node) => {
    const op =
      node.kind === 'parallel'
        ? `=> ${node.m ?? '?'}/${node.n ?? '?'}`
        : (BT_OP_SYMBOL[node.kind] ?? node.kind);
    const title = `[${op}] ${truncateText(node.label ?? node.id, 28)}`;
    const lines = [title];
    if (node.status) lines.push(`status=${node.status}`);

    const style: NodeBoxStyle = {};
    if (node.kind === 'humanGate' || node.status === 'blocked_human') {
      style.doubleBorder = true;
      style.invertedHeader = true;
      style.badge = '[HUMAN]';
    } else if (node.status === 'running') {
      style.doubleBorder = true;
    } else if (node.status === 'failure') {
      style.hatched = true;
      style.dashed = true;
    } else if (node.status === 'idle') {
      style.dashed = true;
    }

    return {
      id: node.id,
      lines,
      style,
      children: node.children ?? [],
    };
  });

  const body = drawHeaderBanner('BEHAVIOR TREE', pal) + renderPlacedTree(layout.placed, pal);
  return svgDocument(layout.maxX + 24, layout.maxY + 24, pal, body, 'behaviorTree');
}

function countSearchSubtree(node: SearchNode, visited = new Set<SearchNode>()): number {
  if (visited.has(node)) return 0;
  visited.add(node);
  let total = 1;
  for (const c of node.children ?? []) total += countSearchSubtree(c, visited);
  return total;
}

export function renderSearchTreeSvg(ir: SearchTreeIR, pal: MonochromePalette): string {
  const flags: string[] = [ir.mode.toUpperCase()];
  if (ir.collapsePruned) flags.push('COLLAPSE-PRUNED');
  const banner = `SEARCH TREE [${flags.join(' / ')}]`;

  const layout = buildTreeLayout<SearchNode>([ir.root], (node) => {
    const lines: string[] = [truncateText(node.label ?? node.id, 30)];
    const telemetry: string[] = [];
    if (node.N !== undefined) telemetry.push(`N=${formatNum(node.N)}`);
    if (node.V !== undefined) telemetry.push(`V=${formatNum(node.V)}`);
    if (node.P !== undefined) telemetry.push(`P=${formatNum(node.P)}`);
    if (node.ucb !== undefined) telemetry.push(`UCB=${formatNum(node.ucb)}`);
    if (telemetry.length > 0) lines.push(telemetry.join(' '));

    const proofParts: string[] = [];
    if (node.rule) proofParts.push(`rule=${node.rule}`);
    if (node.attrs?.discharge !== undefined) proofParts.push(`discharge=${String(node.attrs.discharge)}`);
    if (node.attrs?.premises !== undefined) proofParts.push(`premises=${String(node.attrs.premises)}`);
    if (proofParts.length > 0) lines.push(proofParts.join(' '));

    const rawChildren = node.children ?? [];
    const prunedCollapsed =
      ir.collapsePruned === true && node.status === 'pruned' && rawChildren.length > 0;
    if (prunedCollapsed) {
      lines.push(`[PRUNED +${countSearchSubtree(node) - 1}]`);
    } else if (node.status) {
      lines.push(`status=${node.status}`);
    }

    const isPv = node.pv === true && ir.highlightPrincipalVariation !== false;
    const style: NodeBoxStyle = {};
    if (isPv) {
      style.thickBorder = true;
      style.doubleBorder = true;
      style.invertedHeader = true;
      style.badge = '[PV]';
    } else if (node.status === 'pruned') {
      style.dashed = true;
    } else if (node.status === 'verified') {
      style.doubleBorder = true;
    } else if (node.status === 'refuted') {
      style.hatched = true;
      style.dashed = true;
    }

    return {
      id: node.id,
      lines,
      style,
      children: prunedCollapsed ? [] : rawChildren,
      edgeStrong: isPv,
      edgeDashed: node.status === 'pruned' ? '4 3' : undefined,
    };
  });

  const body = drawHeaderBanner(banner, pal) + renderPlacedTree(layout.placed, pal);
  return svgDocument(layout.maxX + 24, layout.maxY + 24, pal, body, 'searchTree');
}
