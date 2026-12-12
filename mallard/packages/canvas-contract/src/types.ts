import type { SourceSpan } from '@mallard/spec';

export type CanvasView = 'graph' | 'matrix' | 'split' | 'canvas' | 'inline';

export type NodeCoordTuple = [number, number];

export interface CanvasLayoutHint {
  view?: CanvasView;
  nodes?: Record<string, NodeCoordTuple>;
  collapsed?: string[];
  matrixOrder?: string[];
}

export interface MallardStyleHint {
  preset?: string;
  background?: string;
}

export interface MallardCanvasState {
  nodes?: Record<string, NodeCoordTuple>;
  collapsed?: string[];
  matrixOrder?: string[];
}

export interface MallardHeaderMeta {
  view?: CanvasView;
  style?: MallardStyleHint;
  canvas?: MallardCanvasState;
  sidecar?: string;
  [key: string]: unknown;
}

export interface MoveNodeOp {
  op: 'moveNode';
  nodeId: string;
  x: number;
  y: number;
}

export interface SetCollapsedOp {
  op: 'setCollapsed';
  nodeId: string;
  collapsed: boolean;
}

export interface SetStyleOp {
  op: 'setStyle';
  preset?: string;
  background?: string;
}

export interface SetViewOp {
  op: 'setView';
  view: CanvasView;
}

export interface ReorderAxisOp {
  op: 'reorderAxis';
  order: string[];
}

export type HeaderCanvasOperation =
  | MoveNodeOp
  | SetCollapsedOp
  | SetStyleOp
  | SetViewOp
  | ReorderAxisOp;

export interface EditCellOp {
  op: 'editCell';
  rowId: string;
  colId: string;
  weight: number;
  label?: string;
}

export interface RelabelOp {
  op: 'relabel';
  nodeId: string;
  label: string;
}

export interface ReconnectOp {
  op: 'reconnect';
  edgeId: string;
  from?: string;
  to?: string;
}

export type BodyCanvasOperation = EditCellOp | RelabelOp | ReconnectOp;

export type CanvasOperation = HeaderCanvasOperation | BodyCanvasOperation;

export interface SourcePatch {
  startLine: number;
  endLine: number;
  lines: string[];
}

export interface LinkageCell {
  rowId: string;
  colId: string;
  edgeIds: string[];
  spans: SourceSpan[];
}

export type LinkageEvent =
  | { type: 'highlightEdges'; edgeIds: string[] }
  | { type: 'highlightSourceSpans'; spans: SourceSpan[] };

export interface LinkageMap {
  select(rowId: string, colId: string): LinkageEvent[];
  cellOfEdge(edgeId: string): { rowId: string; colId: string } | null;
}

export type StyleSlotEdition = 'open' | 'closed';
export type StyleColorMode = 'monochrome-bw' | 'polychrome';
export type StylePolarity = 'light' | 'dark';

export interface StyleColorSlots {
  background: string;
  surface: string;
  text: string;
  edge: string;
  accent: string;
}

export interface MonochromeMarkers {
  cycleBadge?: string;
  principalVariationBadge?: string;
  humanGateBadge?: string;
  doubleBorder?: boolean;
  dashedStroke?: string;
  hatchPattern?: boolean;
}

export interface OpenStyleSlotContract {
  edition: 'open';
  colorMode: 'monochrome-bw';
  polarity: StylePolarity;
  preset: string;
  background?: string;
  chromaMax: 0;
  slots: StyleColorSlots;
  monochromeMarkers?: MonochromeMarkers;
}

export interface ClosedStyleSlotContract {
  edition: 'closed';
  colorMode: 'polychrome';
  polarity: StylePolarity;
  preset: string;
  background?: string;
  chromaMax?: number;
  slots: StyleColorSlots;
  monochromeMarkers?: MonochromeMarkers;
}

export type StyleSlotContract = OpenStyleSlotContract | ClosedStyleSlotContract;
