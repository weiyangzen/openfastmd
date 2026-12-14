import { mathBuilder } from './math/validate.ts';
import type {
  BehaviorNode,
  BehaviorTreeIR,
  DagIR,
  DagIntervention,
  DagMode,
  EdgeSpec,
  GraphIR,
  HyperedgeSpec,
  HypergraphIR,
  HypergraphMode,
  MatrixIR,
  MatrixKind,
  MatrixSparseEntry,
  NodeSpec,
  PetriArc,
  PetriNetIR,
  PetriPlace,
  PetriTransition,
  SearchNode,
  SearchTreeIR,
  SearchTreeMode,
  SourceSpan,
  TreeExtraEdge,
  TreeIR,
  TreeMode,
  TreeNode,
  WiringBox,
  WiringDiagramIR,
  WiringPort,
  WiringWire,
} from './ir.ts';

export type NodeInput = string | NodeSpec;
export type EdgeInput = EdgeSpec | readonly [string, string, number?];

export interface GraphInput {
  nodes: readonly NodeInput[];
  edges: readonly EdgeInput[];
  directed?: boolean;
  keyword?: string;
  span?: SourceSpan;
}

export interface DagInput {
  nodes: readonly NodeInput[];
  edges: readonly EdgeInput[];
  mode?: DagMode;
  interventions?: readonly DagIntervention[];
  keyword?: string;
  span?: SourceSpan;
}

export interface TreeInput {
  mode?: TreeMode;
  forest?: boolean;
  root: TreeNode | readonly TreeNode[];
  extraEdges?: readonly TreeExtraEdge[];
  keyword?: string;
  span?: SourceSpan;
}

export interface SearchTreeInput {
  mode?: SearchTreeMode;
  collapsePruned?: boolean;
  highlightPrincipalVariation?: boolean;
  root: SearchNode;
  keyword?: string;
  span?: SourceSpan;
}

export interface MatrixInput {
  kind: MatrixKind;
  rows: readonly string[];
  cols?: readonly string[];
  values: readonly (readonly number[])[];
  edgeIds?: readonly (readonly (readonly string[])[])[];
  rowStochastic?: boolean;
  symmetric?: boolean;
  sparse?: readonly MatrixSparseEntry[];
  rowSpans?: readonly SourceSpan[];
  keyword?: string;
  span?: SourceSpan;
}

export interface HyperedgeInput {
  id?: string;
  members?: readonly string[];
  tail?: readonly string[];
  head?: readonly string[];
  label?: string;
  span?: SourceSpan;
}

export interface HypergraphInput {
  mode?: HypergraphMode;
  vertices: readonly NodeInput[];
  edges: readonly HyperedgeInput[];
  keyword?: string;
  span?: SourceSpan;
}

export interface PetriNetInput {
  places: readonly (string | PetriPlace)[];
  transitions: readonly (string | PetriTransition)[];
  arcs: readonly PetriArc[];
  keyword?: string;
  span?: SourceSpan;
}

export interface WiringDiagramInput {
  boxes: readonly WiringBox[];
  wires: readonly WiringWire[];
  keyword?: string;
  span?: SourceSpan;
}

function normalizeNode(n: NodeInput): NodeSpec {
  if (typeof n === 'string') return { id: n };
  return {
    id: n.id,
    ...(n.label !== undefined ? { label: n.label } : {}),
    ...(n.attrs !== undefined ? { attrs: { ...n.attrs } } : {}),
    ...(n.span !== undefined ? { span: n.span } : {}),
  };
}

function normalizeEdge(e: EdgeInput, index: number): EdgeSpec {
  if (Array.isArray(e)) {
    const [from, to, weight] = e;
    return {
      id: `e${index + 1}`,
      from,
      to,
      weight: weight ?? 1,
    };
  }
  const edge = e as EdgeSpec;
  return {
    ...edge,
    id: edge.id ?? `e${index + 1}`,
    weight: edge.weight ?? 1,
    ...(edge.attrs !== undefined ? { attrs: { ...edge.attrs } } : {}),
  };
}

function cloneTreeNode(node: TreeNode): TreeNode {
  return {
    id: node.id,
    ...(node.label !== undefined ? { label: node.label } : {}),
    ...(node.attrs !== undefined ? { attrs: { ...node.attrs } } : {}),
    ...(node.span !== undefined ? { span: node.span } : {}),
    ...(node.children !== undefined ? { children: node.children.map(cloneTreeNode) } : {}),
  };
}

function cloneBehaviorNode(node: BehaviorNode): BehaviorNode {
  return {
    id: node.id,
    kind: node.kind,
    ...(node.label !== undefined ? { label: node.label } : {}),
    ...(node.m !== undefined ? { m: node.m } : {}),
    ...(node.n !== undefined ? { n: node.n } : {}),
    ...(node.status !== undefined ? { status: node.status } : {}),
    ...(node.attrs !== undefined ? { attrs: { ...node.attrs } } : {}),
    ...(node.span !== undefined ? { span: node.span } : {}),
    ...(node.children !== undefined ? { children: node.children.map(cloneBehaviorNode) } : {}),
  };
}

function cloneSearchNode(node: SearchNode): SearchNode {
  return {
    id: node.id,
    ...(node.label !== undefined ? { label: node.label } : {}),
    ...(node.N !== undefined ? { N: node.N } : {}),
    ...(node.V !== undefined ? { V: node.V } : {}),
    ...(node.P !== undefined ? { P: node.P } : {}),
    ...(node.ucb !== undefined ? { ucb: node.ucb } : {}),
    ...(node.status !== undefined ? { status: node.status } : {}),
    ...(node.pv !== undefined ? { pv: node.pv } : {}),
    ...(node.rule !== undefined ? { rule: node.rule } : {}),
    ...(node.attrs !== undefined ? { attrs: { ...node.attrs } } : {}),
    ...(node.span !== undefined ? { span: node.span } : {}),
    ...(node.children !== undefined ? { children: node.children.map(cloneSearchNode) } : {}),
  };
}

function clonePort(p: WiringPort): WiringPort {
  return {
    name: p.name,
    type: p.type,
    ...(p.span !== undefined ? { span: p.span } : {}),
  };
}

/** Construct a canonical GraphIR. */
export function graph(input: GraphInput): GraphIR {
  return {
    type: 'graph',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    directed: input.directed ?? true,
    nodes: input.nodes.map(normalizeNode),
    edges: input.edges.map((e, i) => normalizeEdge(e, i)),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical DagIR. */
export function dag(input: DagInput): DagIR {
  return {
    type: 'dag',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    mode: input.mode ?? 'dependency',
    nodes: input.nodes.map(normalizeNode),
    edges: input.edges.map((e, i) => normalizeEdge(e, i)),
    ...(input.interventions !== undefined
      ? { interventions: input.interventions.map((iv) => ({ ...iv })) }
      : {}),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical TreeIR (supports single root or forest array). */
export function tree(input: TreeInput): TreeIR {
  const isForestArray = Array.isArray(input.root);
  const forest = input.forest ?? isForestArray;
  return {
    type: 'tree',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    ...(input.mode !== undefined ? { mode: input.mode } : {}),
    ...(forest ? { forest: true } : input.forest === false ? { forest: false } : {}),
    root: isForestArray
      ? (input.root as readonly TreeNode[]).map(cloneTreeNode)
      : cloneTreeNode(input.root as TreeNode),
    ...(input.extraEdges !== undefined
      ? { extraEdges: input.extraEdges.map((e) => ({ ...e })) }
      : {}),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical BehaviorTreeIR from a root BehaviorNode. */
export function behaviorTree(
  root: BehaviorNode | { root: BehaviorNode; keyword?: string; span?: SourceSpan },
): BehaviorTreeIR {
  if ('root' in root && !('kind' in root)) {
    return {
      type: 'behaviorTree',
      ...(root.keyword !== undefined ? { keyword: root.keyword } : {}),
      root: cloneBehaviorNode(root.root),
      ...(root.span !== undefined ? { span: root.span } : {}),
    };
  }
  return {
    type: 'behaviorTree',
    root: cloneBehaviorNode(root as BehaviorNode),
  };
}

/** Construct a canonical SearchTreeIR. */
export function searchTree(input: SearchTreeInput): SearchTreeIR {
  return {
    type: 'searchTree',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    mode: input.mode ?? 'mcts',
    ...(input.collapsePruned !== undefined ? { collapsePruned: input.collapsePruned } : {}),
    ...(input.highlightPrincipalVariation !== undefined
      ? { highlightPrincipalVariation: input.highlightPrincipalVariation }
      : {}),
    root: cloneSearchNode(input.root),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical MatrixIR (`cols` defaults to `rows`). */
export function matrix(input: MatrixInput): MatrixIR {
  const rows = [...input.rows];
  const cols = input.cols !== undefined ? [...input.cols] : [...input.rows];
  return {
    type: 'matrix',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    kind: input.kind,
    rows,
    cols,
    values: input.values.map((r) => [...r]),
    ...(input.edgeIds !== undefined
      ? { edgeIds: input.edgeIds.map((row) => row.map((cell) => [...cell])) }
      : {}),
    ...(input.rowStochastic !== undefined ? { rowStochastic: input.rowStochastic } : {}),
    ...(input.symmetric !== undefined ? { symmetric: input.symmetric } : {}),
    ...(input.sparse !== undefined ? { sparse: input.sparse.map((s) => ({ ...s })) } : {}),
    ...(input.rowSpans !== undefined ? { rowSpans: [...input.rowSpans] } : {}),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical HypergraphIR. */
export function hypergraph(input: HypergraphInput): HypergraphIR {
  const edges: HyperedgeSpec[] = input.edges.map((e, i) => ({
    id: e.id ?? `e${i + 1}`,
    ...(e.members !== undefined ? { members: [...e.members] } : {}),
    ...(e.tail !== undefined ? { tail: [...e.tail] } : {}),
    ...(e.head !== undefined ? { head: [...e.head] } : {}),
    ...(e.label !== undefined ? { label: e.label } : {}),
    ...(e.span !== undefined ? { span: e.span } : {}),
  }));
  return {
    type: 'hypergraph',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    mode: input.mode ?? 'undirected',
    vertices: input.vertices.map(normalizeNode),
    edges,
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical PetriNetIR. */
export function petriNet(input: PetriNetInput): PetriNetIR {
  return {
    type: 'petriNet',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    places: input.places.map((p) => (typeof p === 'string' ? { id: p } : { ...p })),
    transitions: input.transitions.map((t) => (typeof t === 'string' ? { id: t } : { ...t })),
    arcs: input.arcs.map((a) => ({
      ...a,
      weight: a.weight ?? 1,
    })),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

/** Construct a canonical WiringDiagramIR. */
export function wiringDiagram(input: WiringDiagramInput): WiringDiagramIR {
  return {
    type: 'wiringDiagram',
    ...(input.keyword !== undefined ? { keyword: input.keyword } : {}),
    boxes: input.boxes.map((b) => ({
      id: b.id,
      ...(b.label !== undefined ? { label: b.label } : {}),
      inputs: b.inputs.map(clonePort),
      outputs: b.outputs.map(clonePort),
      ...(b.span !== undefined ? { span: b.span } : {}),
    })),
    wires: input.wires.map((w) => ({ ...w })),
    ...(input.span !== undefined ? { span: input.span } : {}),
  };
}

export const commutativeDiagram = mathBuilder('commutativeDiagram');
export const hasseDiagram = mathBuilder('hasseDiagram');
export const mathPlot = mathBuilder('mathPlot');
export const vennDiagram = mathBuilder('vennDiagram');
export const proofTree = mathBuilder('proofTree');
export const phasePortrait = mathBuilder('phasePortrait');
export const markovChain = mathBuilder('markovChain');
