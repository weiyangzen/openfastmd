import type { Diagnostic, OpaqueDiagramIR, SourcePos, SourceSpan } from '@mallard/spec';

export type { Diagnostic, OpaqueDiagramIR, SourcePos, SourceSpan };

export interface NodeSpec {
  id: string;
  label?: string;
  attrs?: Record<string, unknown>;
  span?: SourceSpan;
}

export interface EdgeSpec {
  id?: string;
  from: string;
  to: string;
  weight?: number;
  label?: string;
  attrs?: Record<string, unknown>;
  span?: SourceSpan;
}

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

export type BehaviorStatus =
  | 'idle'
  | 'running'
  | 'success'
  | 'failure'
  | 'blocked_human';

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

export type SearchNodeStatus =
  | 'active'
  | 'expanded'
  | 'pruned'
  | 'terminal'
  | 'verified'
  | 'refuted';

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
  | 'adjacency'
  | 'dsm'
  | 'transition'
  | 'incidence'
  | 'attention'
  | 'alignment'
  | 'confusion';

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
