import {
  createDiagnostic,
  findKeywordLocation,
  serializeOpaque,
  SPEC_DIAGNOSTIC_CODES,
} from '@mallard/spec';
import type { Diagnostic, OpaqueDiagramIR, ParseResult } from '@mallard/spec';
import type { MallardDocumentIR } from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import {
  BEHAVIOR_TREE_KEYWORDS,
  parse as parseTreeFamily,
  SEARCH_TREE_KEYWORDS,
  serialize as serializeTreeFamily,
  TREE_FAMILY_KEYWORDS,
  TREE_KEYWORDS,
} from './trees/index.ts';
import type { TreeFamilyIR } from './trees/index.ts';
import {
  MATRIX_KEYWORD_KIND,
  parse as parseMatrixFamily,
  serialize as serializeMatrixFamily,
} from './matrices/index.ts';
import type { MatrixDialectIR } from './matrices/index.ts';
import {
  DAG_HYPERGRAPH_KEYWORDS,
  DAG_KEYWORDS,
  HYPERGRAPH_KEYWORDS,
  parse as parseDagHypergraphFamily,
  serialize as serializeDagHypergraphFamily,
} from './dag-hypergraph/index.ts';
import type { DagHypergraphIR } from './dag-hypergraph/index.ts';
import {
  parse as parsePetriWiringFamily,
  PETRI_NET_KEYWORDS,
  PETRI_WIRING_KEYWORDS,
  serialize as serializePetriWiringFamily,
  WIRING_DIAGRAM_KEYWORDS,
} from './petri-wiring/index.ts';
import type { PetriWiringIR } from './petri-wiring/index.ts';

export type {
  BehaviorNode,
  BehaviorNodeKind,
  BehaviorStatus,
  BehaviorTreeIR,
  BehaviorTreeWithMeta,
  EdgeFormatMeta,
  HeaderPropKey,
  NodeFormatMeta,
  SearchNode,
  SearchNodeStatus,
  SearchTreeIR,
  SearchTreeMode,
  SearchTreeWithMeta,
  TreeDialectId,
  TreeExtraEdge,
  TreeExtraEdgeKind,
  TreeFamilyIR,
  TreeIR,
  TreeMode,
  TreeNode,
  TreeParseResult,
  TreeSyntaxMeta,
  TreeWithMeta,
} from './trees/index.ts';

export {
  BEHAVIOR_TREE_KEYWORDS,
  parseBehaviorTree,
  parseSearchTree,
  parseTree,
  SEARCH_TREE_KEYWORDS,
  serializeBehaviorTree,
  serializeSearchTree,
  serializeTree,
  TREE_FAMILY_KEYWORDS,
  TREE_KEYWORDS,
} from './trees/index.ts';

export type {
  LinkageCell,
  LinkageEvent,
  MatrixCellLocation,
  MatrixDialectIR,
  MatrixFormatMeta,
  MatrixIRSnapshot,
  MatrixLinkageResult,
  MatrixParseResult,
  MatrixReprMode,
  MatrixSparseEntryExt,
  MatrixStatement,
  SourcePatch,
} from './matrices/index.ts';

export {
  MATRIX_KIND_ALIASES,
  MATRIX_KEYWORD_KIND,
  MATRIX_KINDS,
  matrixLinkage,
  ORDER_KIND_ALIASES,
  reorder,
  reorderMatrix,
} from './matrices/index.ts';

export type {
  DagAnalysis,
  DagCriticalPath,
  DagDialectIR,
  DagHypergraphDiagramId,
  DagHypergraphIR,
  DagHypergraphParseResult,
  DagIR,
  DagIntervention,
  DagMode,
  DagSnapshot,
  DagSyntaxMeta,
  EdgeSpec,
  HyperedgeSnapshot,
  HyperedgeSpec,
  HypergraphDialectIR,
  HypergraphIR,
  HypergraphMode,
  HypergraphSnapshot,
  HypergraphSyntaxMeta,
  LatticeSummary,
  NodeSpec,
} from './dag-hypergraph/index.ts';

export {
  backdoorPaths,
  computeDagAnalysis,
  DAG_HYPERGRAPH_KEYWORDS,
  DAG_KEYWORDS,
  fromIncidenceMatrix,
  HYPERGRAPH_KEYWORDS,
  isDSeparated,
  isValidAdjustmentSet,
  join,
  meet,
  openPaths,
  parseDag,
  parseHypergraph,
  serializeDag,
  serializeHypergraph,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
} from './dag-hypergraph/index.ts';

export type {
  PetriArc,
  PetriArcSnapshot,
  PetriNetDialectIR,
  PetriNetIR,
  PetriNetSnapshot,
  PetriNetSyntaxMeta,
  PetriPlace,
  PetriPlaceSnapshot,
  PetriTransition,
  PetriTransitionSnapshot,
  PetriWiringDiagramId,
  PetriWiringIR,
  PetriWiringParseResult,
  WiringBox,
  WiringBoxSnapshot,
  WiringDiagramDialectIR,
  WiringDiagramIR,
  WiringDiagramSnapshot,
  WiringDiagramSyntaxMeta,
  WiringPort,
  WiringPortSnapshot,
  WiringWire,
  WiringWireSnapshot,
} from './petri-wiring/index.ts';

export {
  addTrace,
  composeParallel,
  composeSerial,
  enabledTransitions,
  fireTransition,
  parsePetriNet,
  parseWiringDiagram,
  PETRI_NET_KEYWORDS,
  PETRI_WIRING_KEYWORDS,
  serializePetriNet,
  serializeWiringDiagram,
  WIRING_DIAGRAM_KEYWORDS,
} from './petri-wiring/index.ts';

export type { Diagnostic, OpaqueDiagramIR, ParseResult, SourcePos, SourceSpan } from '@mallard/spec';
export type {
  MallardDocumentIR,
  MatrixAggregate,
  MatrixFeedbackCell,
  MatrixIR,
  MatrixKind,
  MatrixSparseEntry,
  ReorderKind,
  ReorderOptions,
  ReorderResult,
} from '@mallard/core';

export type TopologyDiagramId =
  | 'tree'
  | 'behaviorTree'
  | 'searchTree'
  | 'matrix'
  | 'dag'
  | 'hypergraph'
  | 'petriNet'
  | 'wiringDiagram';

export type TopologyIR =
  | TreeFamilyIR
  | MatrixDialectIR
  | DagHypergraphIR
  | PetriWiringIR
  | OpaqueDiagramIR;

/** Canonical topology diagram identifiers exported by `@mallard/topology`. */
export const diagramIds: readonly TopologyDiagramId[] = Object.freeze([
  'tree',
  'behaviorTree',
  'searchTree',
  'matrix',
  'dag',
  'hypergraph',
  'petriNet',
  'wiringDiagram',
]);

export const TOPOLOGY_KEYWORDS: readonly string[] = Object.freeze([
  ...TREE_FAMILY_KEYWORDS,
  ...Object.keys(MATRIX_KEYWORD_KIND),
  ...DAG_HYPERGRAPH_KEYWORDS,
  ...PETRI_WIRING_KEYWORDS,
]);

const TREE_SET = new Set<string>(TREE_FAMILY_KEYWORDS);
const MATRIX_SET = new Set<string>(Object.keys(MATRIX_KEYWORD_KIND));
const DAG_HYPER_SET = new Set<string>(DAG_HYPERGRAPH_KEYWORDS);
const PETRI_WIRING_SET = new Set<string>(PETRI_WIRING_KEYWORDS);

/**
 * Parse any Mallard mathematical topology dialect (`tree`, `behaviorTree`, `searchTree`,
 * `matrix`, `dag`, `hypergraph`, `petriNet`, `wiringDiagram` and all canonical aliases)
 * into a `@mallard/core`-compatible IR with 1-based diagnostics.
 */
export function parse(source: string): ParseResult<TopologyIR> {
  const env = decodeFence(source);
  let bodyLineOffset = 0;
  const bodyStartOffset = Math.max(0, source.length - env.body.length);
  for (let i = 0; i < bodyStartOffset; i++) {
    if (source[i] === '\n') bodyLineOffset += 1;
  }
  const bodyLoc = findKeywordLocation(env.body);
  const fullLoc = bodyLoc ?? findKeywordLocation(source);
  const kw = bodyLoc?.keyword ?? fullLoc?.keyword ?? '';

  if (TREE_SET.has(kw)) {
    return parseTreeFamily(source) as ParseResult<TopologyIR>;
  }
  if (MATRIX_SET.has(kw)) {
    return parseMatrixFamily(source) as ParseResult<TopologyIR>;
  }
  if (DAG_HYPER_SET.has(kw)) {
    return parseDagHypergraphFamily(source) as ParseResult<TopologyIR>;
  }
  if (PETRI_WIRING_SET.has(kw)) {
    return parsePetriWiringFamily(source) as ParseResult<TopologyIR>;
  }

  const line = bodyLoc ? bodyLoc.line + bodyLineOffset : (fullLoc?.line ?? 1);
  const column = bodyLoc?.column ?? fullLoc?.column ?? 1;
  const diagnostics: Diagnostic[] = [
    ...env.diagnostics,
    createDiagnostic(
      SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
      'error',
      Math.max(1, line),
      Math.max(1, column),
      kw ? `Unsupported Mallard topology keyword '${kw}'` : 'Missing Mallard topology diagram keyword',
    ),
  ];
  return {
    ir: { type: 'opaque', keyword: kw, source },
    diagnostics,
  };
}

/** Serialize any `@mallard/topology` IR back to lossless, byte-idempotent Mallard text. */
export function serialize(ir: TopologyIR | MallardDocumentIR): string {
  switch (ir.type) {
    case 'tree':
    case 'behaviorTree':
    case 'searchTree':
      return serializeTreeFamily(ir as TreeFamilyIR);
    case 'matrix':
      return serializeMatrixFamily(ir as MatrixDialectIR);
    case 'dag':
    case 'hypergraph':
      return serializeDagHypergraphFamily(ir as DagHypergraphIR);
    case 'petriNet':
    case 'wiringDiagram':
      return serializePetriWiringFamily(ir as PetriWiringIR);
    case 'opaque':
      return serializeOpaque(ir as OpaqueDiagramIR);
    default:
      throw new Error(`Unsupported topology IR type '${String((ir as { type?: unknown })?.type)}'`);
  }
}

export {
  BEHAVIOR_TREE_KEYWORDS as BT_KEYWORDS,
  DAG_KEYWORDS as POSET_KEYWORDS,
  HYPERGRAPH_KEYWORDS as HYPER_KEYWORDS,
  PETRI_NET_KEYWORDS as PETRI_KEYWORDS,
  SEARCH_TREE_KEYWORDS as SEARCH_KEYWORDS,
  TREE_KEYWORDS as ORDERED_TREE_KEYWORDS,
  WIRING_DIAGRAM_KEYWORDS as WIRING_KEYWORDS,
};
