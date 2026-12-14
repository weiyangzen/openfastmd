import type { Diagnostic, OpaqueDiagramIR, SourcePos, SourceSpan } from '@mallard/spec';

export type { Diagnostic, OpaqueDiagramIR, SourcePos, SourceSpan };

import type { NodeSpec, EdgeSpec } from '@mallard/spec';
export type { NodeSpec, EdgeSpec };

export interface GraphIR {
  type: 'graph';
  keyword?: string;
  directed?: boolean;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  span?: SourceSpan;
}

export type DagMode = 'dependency' | 'causal' | 'hasse' | 'lattice';

export interface DagIntervention {
  variable: string;
  value: unknown;
  span?: SourceSpan;
}

export interface DagIR {
  type: 'dag';
  keyword?: string;
  mode?: DagMode;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  interventions?: DagIntervention[];
  span?: SourceSpan;
}

export type TreeMode = 'ordered' | 'trie' | 'merkle' | 'dendrogram' | 'spanning';

export interface TreeNode {
  id: string;
  label?: string;
  attrs?: Record<string, unknown>;
  children?: TreeNode[];
  span?: SourceSpan;
}

export type TreeExtraEdgeKind = 'back' | 'cross' | 'forward';

export interface TreeExtraEdge {
  id?: string;
  kind: TreeExtraEdgeKind;
  from: string;
  to: string;
  label?: string;
  span?: SourceSpan;
}

export interface TreeIR {
  type: 'tree';
  keyword?: string;
  mode?: TreeMode;
  forest?: boolean;
  root: TreeNode | TreeNode[];
  extraEdges?: TreeExtraEdge[];
  span?: SourceSpan;
}

export type BehaviorNodeKind =
  | 'seq'
  | 'fallback'
  | 'parallel'
  | 'reactiveSeq'
  | 'reactiveFallback'
  | 'retry'
  | 'timeout'
  | 'inverter'
  | 'guard'
  | 'humanGate'
  | 'act'
  | 'cond';

export type BehaviorStatus = 'idle' | 'running' | 'success' | 'failure' | 'blocked_human';

export interface BehaviorNode {
  id: string;
  kind: BehaviorNodeKind | string;
  label?: string;
  m?: number;
  n?: number;
  status?: BehaviorStatus | string;
  children?: BehaviorNode[];
  attrs?: Record<string, unknown>;
  span?: SourceSpan;
}

export interface BehaviorTreeIR {
  type: 'behaviorTree';
  keyword?: string;
  root: BehaviorNode;
  span?: SourceSpan;
}

export type SearchTreeMode = 'mcts' | 'tot' | 'beam' | 'proof';

export type SearchNodeStatus = 'active' | 'expanded' | 'pruned' | 'terminal' | 'verified' | 'refuted';

export interface SearchNode {
  id: string;
  label?: string;
  N?: number;
  V?: number;
  P?: number;
  ucb?: number;
  status?: SearchNodeStatus | string;
  pv?: boolean;
  rule?: string;
  children?: SearchNode[];
  attrs?: Record<string, unknown>;
  span?: SourceSpan;
}

export interface SearchTreeIR {
  type: 'searchTree';
  keyword?: string;
  mode: SearchTreeMode;
  collapsePruned?: boolean;
  highlightPrincipalVariation?: boolean;
  root: SearchNode;
  span?: SourceSpan;
}

export type MatrixKind =
  'adjacency' | 'dsm' | 'transition' | 'incidence' | 'attention' | 'alignment' | 'confusion';

export interface MatrixSparseEntry {
  row: string;
  col: string;
  value: number;
  label?: string;
  span?: SourceSpan;
}

export interface MatrixIR {
  type: 'matrix';
  keyword?: string;
  kind: MatrixKind;
  rows: string[];
  cols?: string[];
  values: number[][];
  edgeIds?: string[][][];
  rowStochastic?: boolean;
  symmetric?: boolean;
  sparse?: MatrixSparseEntry[];
  rowSpans?: SourceSpan[];
  span?: SourceSpan;
}

export type HypergraphMode = 'undirected' | 'directed' | 'bipartite' | 'factorGraph';

export interface HyperedgeSpec {
  id: string;
  members?: string[];
  tail?: string[];
  head?: string[];
  label?: string;
  span?: SourceSpan;
}

export interface HypergraphIR {
  type: 'hypergraph';
  keyword?: string;
  mode?: HypergraphMode;
  vertices: Array<string | NodeSpec>;
  edges: HyperedgeSpec[];
  span?: SourceSpan;
}

export interface PetriPlace {
  id: string;
  label?: string;
  tokens?: number;
  span?: SourceSpan;
}

export interface PetriTransition {
  id: string;
  label?: string;
  gate?: string;
  span?: SourceSpan;
}

export interface PetriArc {
  id?: string;
  from: string;
  to: string;
  weight?: number;
  inhibitor?: boolean;
  span?: SourceSpan;
}

export interface PetriNetIR {
  type: 'petriNet';
  keyword?: string;
  places: PetriPlace[];
  transitions: PetriTransition[];
  arcs: PetriArc[];
  span?: SourceSpan;
}

export interface WiringPort {
  name: string;
  type: string;
  span?: SourceSpan;
}

export interface WiringBox {
  id: string;
  label?: string;
  inputs: WiringPort[];
  outputs: WiringPort[];
  span?: SourceSpan;
}

export interface WiringWire {
  id?: string;
  from: string;
  to: string;
  label?: string;
  trace?: boolean;
  span?: SourceSpan;
}

export interface WiringDiagramIR {
  type: 'wiringDiagram';
  keyword?: string;
  boxes: WiringBox[];
  wires: WiringWire[];
  span?: SourceSpan;
}

type Pt = readonly [number, number];
export type Pos = { offset: number; line: number; column: number };
export type Span = { start: Pos; end: Pos };
export type At<T> = T & { span: Span };
export type Named = At<{ id: string; label: string }>;
export type Pair = At<{ id: string; from: string; to: string }>;
export type Range2 = { x: Pt; y: Pt };
export type Fn =
  'sin' | 'cos' | 'tan' | 'asin' | 'acos' | 'atan' | 'exp' | 'ln' | 'log' | 'sqrt' | 'abs' | 'floor' | 'ceil';
export type Expr = At<
  | { op: 'num'; value: number }
  | { op: 'var'; name: 'x' | 'y' }
  | { op: 'const'; name: 'pi' | 'e' }
  | { op: Fn | 'neg' | 'pos'; arg: Expr }
  | { op: '+' | '-' | '*' | '/' | '^'; left: Expr; right: Expr }
>;
export type ArrowKind = '->' | '-->' | 'hook->' | '->>' | '~>' | '=>';
export type Comm = {
  type: 'commutativeDiagram';
  objects: (Named & { row: number; col: number })[];
  arrows: (Pair & { arrow: ArrowKind; label?: string; bend?: number })[];
  corners: At<{ vertex: string; kind: 'pullback' | 'pushout' }>[];
};
export type OrderIR = {
  type: 'hasseDiagram';
  reduce: boolean;
  elements: Named[];
  relations: Pair[];
  covers: string[];
  bottom?: string;
  top?: string;
  emphasis: At<{ kind: 'join' | 'meet'; a: string; b: string; result: string }>[];
};
export type PlotOp = At<
  { curve: string } & (
    { kind: 'integral'; a: number; b: number } | { kind: 'tangent'; x0: number } | { kind: 'critical' }
  )
>;
export type PlotIR = Range2 & {
  type: 'mathPlot';
  samples: number;
  curves: At<{ id: string; expr: Expr }>[];
  overlays: PlotOp[];
};
export type SetExpr = { set: string } | { op: '∩' | '∪' | '\\'; left: SetExpr; right: SetExpr };
export type VennIR = {
  type: 'vennDiagram';
  universe: string;
  sets: Named[];
  relations: (Pair & { relation: 'subset' | 'disjoint' | 'overlap' })[];
  regions: At<{ expr: SetExpr; mask: number; label?: string; shade: boolean }>[];
};
export type Judgement = Named &
  (
    | { kind: 'assume'; mark?: number }
    | { kind: 'infer'; rule: string; discharges: number[]; premises: string[] }
  );
export type ProofIR = { type: 'proofTree'; nodes: Judgement[]; root: string };
export type PhaseIR = Range2 & {
  type: 'phasePortrait';
  dx: Expr;
  dy: Expr;
  grid: number;
  mode: 'normalized' | 'scaled';
  dt: number;
  steps: number;
  seeds: At<{ point: Pt }>[];
  equilibria: At<{ point: Pt; kind: 'sink' | 'source' | 'saddle' | 'center' }>[];
};
export type MarkovIR = {
  type: 'markovChain';
  states: (Named & { initial: boolean; absorbing: boolean; accepting: boolean })[];
  edges: (Pair & { p: number; lexeme: string; pSpan: Span; label?: string })[];
};
export type MathIR = At<Comm | OrderIR | PlotIR | VennIR | ProofIR | PhaseIR | MarkovIR>;
export type CommutativeDiagramIR = At<Comm>;
export type HasseDiagramIR = At<OrderIR>;
export type MathPlotIR = At<PlotIR>;
export type VennDiagramIR = At<VennIR>;
export type ProofTreeIR = At<ProofIR>;
export type PhasePortraitIR = At<PhaseIR>;
export type MarkovChainIR = At<MarkovIR>;

export interface GenericNodeLinkIR {
  type: string;
  keyword?: string;
  directed?: boolean;
  nodes?: Array<string | NodeSpec>;
  edges?: Array<Partial<EdgeSpec> & { source?: string; target?: string }>;
  span?: SourceSpan;
}

export type MallardDocumentIR =
  | OpaqueDiagramIR
  | GraphIR
  | DagIR
  | TreeIR
  | BehaviorTreeIR
  | SearchTreeIR
  | MatrixIR
  | HypergraphIR
  | PetriNetIR
  | WiringDiagramIR
  | MathIR
  | GenericNodeLinkIR;

export type MatrixAggregate = 'sum' | 'count' | 'max' | 'last' | 'multiset';

export type ReorderKind = 'topological' | 'rcm' | 'spectral' | 'manual';

export interface ReorderOptions {
  order?: string[];
}

export interface MatrixFeedbackCell {
  row: string;
  col: string;
}

export interface ReorderResult {
  order: string[];
  matrix: MatrixIR;
  feedback: MatrixFeedbackCell[];
}
