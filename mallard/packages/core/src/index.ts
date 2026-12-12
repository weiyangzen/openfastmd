export type {
  BehaviorNode,
  BehaviorNodeKind,
  BehaviorStatus,
  BehaviorTreeIR,
  DagIR,
  DagIntervention,
  DagMode,
  Diagnostic,
  EdgeSpec,
  GenericNodeLinkIR,
  GraphIR,
  HyperedgeSpec,
  HypergraphIR,
  HypergraphMode,
  MallardDocumentIR,
  MatrixAggregate,
  MatrixFeedbackCell,
  MatrixIR,
  MatrixKind,
  MatrixSparseEntry,
  NodeSpec,
  OpaqueDiagramIR,
  PetriArc,
  PetriNetIR,
  PetriPlace,
  PetriTransition,
  ReorderKind,
  ReorderOptions,
  ReorderResult,
  SearchNode,
  SearchNodeStatus,
  SearchTreeIR,
  SearchTreeMode,
  SourcePos,
  SourceSpan,
  TreeExtraEdge,
  TreeExtraEdgeKind,
  TreeIR,
  TreeMode,
  TreeNode,
  WiringBox,
  WiringDiagramIR,
  WiringPort,
  WiringWire,
} from './ir.ts';

export type {
  DagInput,
  EdgeInput,
  GraphInput,
  HyperedgeInput,
  HypergraphInput,
  MatrixInput,
  NodeInput,
  PetriNetInput,
  SearchTreeInput,
  TreeInput,
  WiringDiagramInput,
} from './builders.ts';

export {
  behaviorTree,
  dag,
  graph,
  hypergraph,
  matrix,
  petriNet,
  searchTree,
  tree,
  wiringDiagram,
} from './builders.ts';

export type {
  AdjacencyMatrixOptions,
  IncidenceToHypergraphOptions,
} from './bijections.ts';

export {
  fromIncidenceMatrix,
  fromMatrixToGraph,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
} from './bijections.ts';

export { reorder } from './reorder.ts';
export { validate } from './validators.ts';
