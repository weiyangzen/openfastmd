import type { Diagnostic, EdgeSpec, NodeSpec, SourceSpan } from '@mallard/spec';
import type { TreeIR } from '@mallard/core';
import type { DecodedFence } from '@mallard/envelope';

export type ChartsHierarchyId =
  | 'pie'
  | 'quadrantChart'
  | 'xychart'
  | 'sankey'
  | 'radar'
  | 'treemap'
  | 'mindmap'
  | 'venn'
  | 'ishikawa'
  | 'treeView'
  | 'info';

export type ChartsStmtKind =
  | 'comment'
  | 'directive'
  | 'blank'
  | 'accTitle'
  | 'accDescr'
  | 'title'
  | 'pieSlice'
  | 'quadAxis'
  | 'quadLabel'
  | 'quadPoint'
  | 'quadClassDef'
  | 'xyAxis'
  | 'xySeries'
  | 'sankeyLink'
  | 'radarAxis'
  | 'radarCurve'
  | 'radarOption'
  | 'treemapNode'
  | 'treemapClassDef'
  | 'mindmapNode'
  | 'mindmapModifier'
  | 'vennSet'
  | 'vennUnion'
  | 'vennText'
  | 'vennStyle'
  | 'ishikawaNode'
  | 'treeViewNode'
  | 'infoShow';

export interface ChartsStmt {
  kind: ChartsStmtKind;
  indent?: string;
  inlineComment?: string;
  data: Record<string, unknown>;
}

export interface ChartsBaseIR {
  type: ChartsHierarchyId;
  keyword: string;
  headerLine: string;
  directed: boolean;
  trailingNewline: boolean;
  title?: string;
  accTitle?: string;
  accDescr?: string;
  accDescrBlock?: boolean;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  statements: ChartsStmt[];
  envelope: DecodedFence;
  span?: SourceSpan;
}

export interface PieSliceIR {
  label: string;
  value: number;
  rawValue: string;
  quote: '"' | "'";
}

export interface PieIR extends ChartsBaseIR {
  type: 'pie';
  showData: boolean;
  sections: PieSliceIR[];
}

export interface QuadrantPointIR {
  label: string;
  rawLabel: string;
  className?: string;
  x: number;
  y: number;
  rawX: string;
  rawY: string;
  rawStyles?: string;
}

export interface QuadrantIR extends ChartsBaseIR {
  type: 'quadrantChart';
  xAxis?: { left: string; right?: string; hasArrow: boolean };
  yAxis?: { left: string; right?: string; hasArrow: boolean };
  quadrants: Record<number, string>;
  points: QuadrantPointIR[];
  classDefs: Array<{ id: string; rawStyles: string }>;
}

export interface XYAxisIR {
  title?: string;
  rawTitle?: string;
  kind: 'band' | 'linear' | 'title';
  categories?: string[];
  rawCategories?: string;
  min?: number;
  max?: number;
  rawMin?: string;
  rawMax?: string;
}

export interface XYSeriesIR {
  kind: 'bar' | 'line';
  title?: string;
  rawTitle?: string;
  values: number[];
  rawValues: string[];
}

export interface XYChartIR extends ChartsBaseIR {
  type: 'xychart';
  orientation: 'vertical' | 'horizontal';
  xAxis?: XYAxisIR;
  yAxis?: XYAxisIR;
  series: XYSeriesIR[];
}

export interface SankeyLinkIR {
  source: string;
  target: string;
  value: number | typeof Number.NaN;
  rawSource: string;
  rawTarget: string;
  rawValue: string;
}

export interface SankeyIR extends ChartsBaseIR {
  type: 'sankey';
  links: SankeyLinkIR[];
}

export interface RadarAxisIR {
  name: string;
  label: string;
  bracketQuote?: '"' | "'";
  hasLabelBracket: boolean;
}

export interface RadarCurveIR {
  name: string;
  label: string;
  hasLabelBracket: boolean;
  bracketQuote?: '"' | "'";
  entries: number[];
  rawEntries: string;
  multiline: boolean;
}

export interface RadarOptionsIR {
  showLegend: boolean;
  ticks: number;
  max: number | null;
  min: number;
  graticule: 'circle' | 'polygon';
}

export interface RadarIR extends ChartsBaseIR {
  type: 'radar';
  axes: RadarAxisIR[];
  curves: RadarCurveIR[];
  options: RadarOptionsIR;
}

export interface TreemapNodeIR {
  id: string;
  name: string;
  quote: '"' | "'";
  value?: number;
  rawValue?: string;
  classSelector?: string;
  indent: number;
  children: TreemapNodeIR[];
}

export interface TreemapIR extends ChartsBaseIR {
  type: 'treemap';
  roots: TreemapNodeIR[];
  classDefs: Array<{ id: string; styles: string; trailingSemi: boolean }>;
  tree: TreeIR;
}

export type MindmapShape =
  | 'default'
  | 'square'
  | 'rounded'
  | 'circle'
  | 'bang'
  | 'cloud'
  | 'hexagon';

export interface MindmapNodeIR {
  id: string;
  nodeId: string;
  label: string;
  shape: MindmapShape;
  indent: number;
  icon?: string;
  cssClasses?: string;
  rawHead: string;
  children: MindmapNodeIR[];
}

export interface MindmapIR extends ChartsBaseIR {
  type: 'mindmap';
  root?: MindmapNodeIR;
  tree: TreeIR;
}

export interface VennSubsetIR {
  kind: 'set' | 'union';
  sets: string[];
  label?: string;
  size?: number;
  rawSize?: string;
  hasBracketLabel: boolean;
}

export interface VennTextIR {
  id: string;
  label: string;
  sets: string[];
  rawTail: string;
}

export interface VennIR extends ChartsBaseIR {
  type: 'venn';
  subsets: VennSubsetIR[];
  texts: VennTextIR[];
  styles: Array<{ targets: string[]; rawTargets: string; rawStyles: string }>;
}

export interface IshikawaNodeIR {
  id: string;
  text: string;
  indent: number;
  children: IshikawaNodeIR[];
}

export interface IshikawaIR extends ChartsBaseIR {
  type: 'ishikawa';
  root?: IshikawaNodeIR;
  inlineRootText?: string;
  tree: TreeIR;
}

export interface TreeViewNodeIR {
  id: string;
  name: string;
  quote: '"' | "'";
  level: number;
  children: TreeViewNodeIR[];
}

export interface TreeViewIR extends ChartsBaseIR {
  type: 'treeView';
  roots: TreeViewNodeIR[];
  tree: TreeIR;
}

export interface InfoIR extends ChartsBaseIR {
  type: 'info';
  showInfo: boolean;
}

export type ChartsHierarchyIR =
  | PieIR
  | QuadrantIR
  | XYChartIR
  | SankeyIR
  | RadarIR
  | TreemapIR
  | MindmapIR
  | VennIR
  | IshikawaIR
  | TreeViewIR
  | InfoIR;

export interface ChartsHierarchyParseResult<T extends ChartsHierarchyIR = ChartsHierarchyIR> {
  ir: T;
  diagnostics: Diagnostic[];
}
