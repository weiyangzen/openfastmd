import { findKeywordLocation } from '@mallard/spec';
import type { TreeIR } from '@mallard/core';
import { parseInfo, serializeInfo } from './info.ts';
import { parseIshikawa, serializeIshikawa } from './ishikawa.ts';
import { parseMindmap, serializeMindmap } from './mindmap.ts';
import { parsePie, serializePie } from './pie.ts';
import { parseQuadrant, serializeQuadrant } from './quadrant.ts';
import { parseRadar, serializeRadar } from './radar.ts';
import { parseSankey, serializeSankey } from './sankey.ts';
import { buildBaseIr, makeError, preprocessChartsSource } from './shared.ts';
import { parseTreeView, serializeTreeView } from './tree_view.ts';
import { parseTreemap, serializeTreemap } from './treemap.ts';
import { parseVenn, serializeVenn } from './venn.ts';
import { parseXYChart, serializeXYChart } from './xychart.ts';
import type {
  ChartsHierarchyId,
  ChartsHierarchyIR,
  ChartsHierarchyParseResult,
  IshikawaIR,
  MindmapIR,
  TreeViewIR,
  TreemapIR,
} from './types.ts';

export type {
  ChartsBaseIR,
  ChartsHierarchyId,
  ChartsHierarchyIR,
  ChartsHierarchyParseResult,
  ChartsStmt,
  ChartsStmtKind,
  InfoIR,
  IshikawaIR,
  IshikawaNodeIR,
  MindmapIR,
  MindmapNodeIR,
  MindmapShape,
  PieIR,
  PieSliceIR,
  QuadrantIR,
  QuadrantPointIR,
  RadarAxisIR,
  RadarCurveIR,
  RadarIR,
  RadarOptionsIR,
  SankeyIR,
  SankeyLinkIR,
  TreeViewIR,
  TreeViewNodeIR,
  TreemapIR,
  TreemapNodeIR,
  VennIR,
  VennSubsetIR,
  VennTextIR,
  XYAxisIR,
  XYChartIR,
  XYSeriesIR,
} from './types.ts';

export { parseInfo, serializeInfo } from './info.ts';
export { parseIshikawa, serializeIshikawa } from './ishikawa.ts';
export { parseMindmap, serializeMindmap } from './mindmap.ts';
export { parsePie, serializePie } from './pie.ts';
export { parseQuadrant, serializeQuadrant } from './quadrant.ts';
export { parseRadar, serializeRadar } from './radar.ts';
export { parseSankey, serializeSankey } from './sankey.ts';
export { parseTreeView, serializeTreeView } from './tree_view.ts';
export { parseTreemap, serializeTreemap } from './treemap.ts';
export { parseVenn, serializeVenn } from './venn.ts';
export { parseXYChart, serializeXYChart } from './xychart.ts';

export const diagramIds: readonly ChartsHierarchyId[] = Object.freeze([
  'pie',
  'quadrantChart',
  'xychart',
  'sankey',
  'radar',
  'treemap',
  'mindmap',
  'venn',
  'ishikawa',
  'treeView',
  'info',
]);

/** Extract the unified `@mallard/core` `TreeIR` bridge from any hierarchical charts-family IR. */
export function toTreeIR(ir: TreeViewIR | IshikawaIR | MindmapIR | TreemapIR): TreeIR {
  return ir.tree;
}

/**
 * Parse any Mermaid charts/hierarchy dialect (`pie`, `quadrantChart`, `xychart`,
 * `sankey`, `radar-beta`, `treemap`, `mindmap`, `venn-beta`, `ishikawa`, `treeView-beta`, `info`)
 * including forward aliases (`radar`, `venn`, `treeView`, `treeview`, `fishbone`, `fishbone-beta`).
 */
export function parse(source: string): ChartsHierarchyParseResult {
  const pre = preprocessChartsSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (kw.startsWith('pie')) return parsePie(source, pre);
  if (kw === 'quadrantChart') return parseQuadrant(source, pre);
  if (kw.startsWith('xychart')) return parseXYChart(source, pre);
  if (kw === 'sankey' || kw === 'sankey-beta') return parseSankey(source, pre);
  if (kw === 'radar-beta' || kw === 'radar') return parseRadar(source, pre);
  if (kw === 'treemap' || kw === 'treemap-beta') return parseTreemap(source, pre);
  if (kw === 'mindmap') return parseMindmap(source, pre);
  if (kw === 'venn-beta' || kw === 'venn') return parseVenn(source, pre);
  if (/^(?:ishikawa|fishbone)(?:-beta)?$/i.test(kw)) return parseIshikawa(source, pre);
  if (kw === 'treeView-beta' || kw === 'treeView' || kw === 'treeview') return parseTreeView(source, pre);
  if (kw === 'info') return parseInfo(source, pre);

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw
        ? `Unsupported or invalid charts-hierarchy diagram keyword '${kw}'`
        : 'Missing charts-hierarchy diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: {
      ...buildBaseIr('info', kw || 'info', kw || 'info', pre.envelope, pre.trailingNewline, false),
      showInfo: false,
    },
    diagnostics,
  };
}

/** Serialize any `ChartsHierarchyIR` back to lossless, byte-idempotent Mermaid source. */
export function serialize(ir: ChartsHierarchyIR): string {
  switch (ir.type) {
    case 'pie':
      return serializePie(ir);
    case 'quadrantChart':
      return serializeQuadrant(ir);
    case 'xychart':
      return serializeXYChart(ir);
    case 'sankey':
      return serializeSankey(ir);
    case 'radar':
      return serializeRadar(ir);
    case 'treemap':
      return serializeTreemap(ir);
    case 'mindmap':
      return serializeMindmap(ir);
    case 'venn':
      return serializeVenn(ir);
    case 'ishikawa':
      return serializeIshikawa(ir);
    case 'treeView':
      return serializeTreeView(ir);
    case 'info':
      return serializeInfo(ir);
  }
}
