export type Role = 'primary' | 'secondary' | 'accent' | 'success' | 'warning' | 'danger' | 'return' | 'muted';
export type Layer =
  'background' | 'regions' | 'grid/axes' | 'routes' | 'surfaces' | 'content' | 'annotations' | 'focus' | 'hits';
export type Pt = readonly [x: number, y: number];
export type Box = readonly [left: number, top: number, width: number, height: number];
export type CellRef = { rowId: string; colId: string };
export type Pick = { nodeId?: string; edgeId?: string; cellRef?: CellRef; label: string; tab: number };
export type Seg =
  | ['M' | 'L', number, number]
  | ['Q', number, number, number, number]
  | ['C', number, number, number, number, number, number]
  | ['Z'];
export type Path = readonly Seg[];
export type Run = {
  text: string;
  at: Pt;
  width: number;
  face: 'body' | 'title' | 'mono' | 'math';
  align: 'start' | 'middle' | 'end';
};
export type Tick = { value: number; at: Pt; label: Run };
export type Cell = {
  ref: CellRef;
  box: Box;
  value: number | null;
  ink: Role;
  label: Run;
  edgeIds: readonly string[];
  hit?: Pick;
};
export type PrimitiveMap = {
  canvasField: { guide: 'none' | 'points' | 'lines' | 'lanes'; guides: readonly Path[] };
  nodeFrame: {
    outline: 'rect' | 'ellipse' | 'diamond' | 'hex' | 'custom';
    shape?: Path;
    rings: 1 | 2;
    heading?: Run;
  };
  portRow: { side: 'in' | 'out' | 'both'; pins: readonly { at: Pt; name: Run }[] };
  metricGrid: { cols: number; items: readonly { box: Box; key: Run; value: Run }[] };
  valueMeter: { min: number; max: number; value: number; axis: 'x' | 'y'; label?: Run };
  statusBadge: { label: Run; mark: 'dot' | 'check' | 'cross' | 'bang' | 'none' };
  connector: {
    path: Path;
    start: 'none' | 'hook' | 'arrow';
    end: 'none' | 'arrow' | 'double' | 'open';
    line: 'solid' | 'dashed' | 'wave' | 'double' | 'heavy';
    lane: number;
  };
  contourHull: { path: Path; fill: 'none' | 'tint' | 'hatch'; caption?: Run };
  matrixGrid: { rows: readonly Run[]; cols: readonly Run[]; cells: readonly Cell[] };
  axisPlot: {
    domainX: Pt;
    domainY: Pt;
    xTicks: readonly Tick[];
    yTicks: readonly Tick[];
    zeroX?: number;
    zeroY?: number;
    clip: Box;
  };
  vectorArrow: { from: Pt; to: Pt; magnitude: number; head: number };
  proofBar: { left: number; right: number; y: number; strokes: 1 | 2; rule: Run; discharge: readonly Run[] };
  vennRegion: {
    loops: readonly Path[];
    mask: number;
    universe: Box;
    paint: 'outline' | 'plain' | 'shade';
    label?: Run;
  };
  annotationPill: { label: Run; leader?: Path; frame: 'none' | 'box' | 'pill' };
  vectorIcon: { paths: readonly Path[]; mode: 'fill' | 'stroke'; name: string };
  mathGlyph: { run: Run; ascent: number; descent: number; outlines?: readonly Path[] };
};
export type Kind = keyof PrimitiveMap;
export type Item<K extends Kind = Kind> = {
  [J in K]: {
    kind: J;
    id: string;
    layer: Exclude<Layer, 'focus' | 'hits'>;
    bounds: Box;
    role: Role;
    hit?: Pick;
    data: PrimitiveMap[J];
  };
}[K];
export type SceneIR = {
  version: 1;
  metrics: 1;
  viewBox: Box;
  title: string;
  description: string;
  items: readonly Item[];
};
export type ComponentRegistry<Context> = {
  readonly [K in Kind]: (ctx: Context, item: Item<K>) => void;
};
export type SceneScope = Readonly<{
  documentDigest: string;
  fence: number;
  occurrence: number;
  view: 'graph' | 'matrix' | 'split' | 'single';
}>;
export type RenderTarget = { mode: 'static' } | { mode: 'live'; selected: readonly string[] };
export type SceneError = { code: string; itemId?: string; message: string };
