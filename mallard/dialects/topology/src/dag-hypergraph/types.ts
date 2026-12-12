import type {
  DagIR,
  DagIntervention,
  DagMode,
  Diagnostic,
  EdgeSpec,
  HyperedgeSpec,
  HypergraphIR,
  HypergraphMode,
  NodeSpec,
  SourcePos,
  SourceSpan,
} from '@mallard/core';
import type { DecodedFence } from '@mallard/envelope';

export type {
  DagIR,
  DagIntervention,
  DagMode,
  Diagnostic,
  EdgeSpec,
  HyperedgeSpec,
  HypergraphIR,
  HypergraphMode,
  NodeSpec,
  SourcePos,
  SourceSpan,
};

export type DagHypergraphDiagramId = 'dag' | 'hypergraph';

export interface DagCriticalPath {
  path: string[];
  length: number;
}

export interface LatticeSummary {
  minimal: string[];
  maximal: string[];
  bottom?: string;
  top?: string;
  isLattice: boolean;
}

export interface DagAnalysis {
  acyclic: boolean;
  topologicalOrder?: string[];
  waves?: string[][];
  criticalPath?: DagCriticalPath;
  lattice?: LatticeSummary;
}

export interface DagNodeSnapshot {
  id: string;
  label?: string;
  attrs?: Record<string, unknown>;
}

export interface DagEdgeSnapshot {
  id?: string;
  from: string;
  to: string;
  weight?: number;
  label?: string;
  attrs?: Record<string, unknown>;
}

export interface DagInterventionSnapshot {
  variable: string;
  value: unknown;
}

export interface DagSnapshot {
  mode?: DagMode;
  accTitle?: string;
  accDescr?: string;
  nodes: DagNodeSnapshot[];
  edges: DagEdgeSnapshot[];
  interventions: DagInterventionSnapshot[];
}

export interface HyperedgeSnapshot {
  id: string;
  members?: string[];
  tail?: string[];
  head?: string[];
  label?: string;
}

export interface HypergraphSnapshot {
  mode?: HypergraphMode;
  accTitle?: string;
  accDescr?: string;
  vertices: DagNodeSnapshot[];
  edges: HyperedgeSnapshot[];
}

export interface DagSyntaxMeta {
  direction?: string;
  bodyDirection?: string;
  headerArgs?: string[];
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  indentUnit: string;
  rawLines: string[];
  accTitle?: string;
  accDescr?: string;
  snapshot: DagSnapshot;
}

export interface HypergraphSyntaxMeta {
  direction?: string;
  bodyDirection?: string;
  headerArgs?: string[];
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  indentUnit: string;
  rawLines: string[];
  accTitle?: string;
  accDescr?: string;
  snapshot: HypergraphSnapshot;
}

export type DagDialectIR = DagIR & {
  accTitle?: string;
  accDescr?: string;
  analysis?: DagAnalysis;
  envelope?: DecodedFence;
  meta?: DagSyntaxMeta;
};

export type HypergraphDialectIR = HypergraphIR & {
  accTitle?: string;
  accDescr?: string;
  envelope?: DecodedFence;
  meta?: HypergraphSyntaxMeta;
};

export type DagHypergraphIR = DagDialectIR | HypergraphDialectIR;

export interface DagHypergraphParseResult<TIr = DagHypergraphIR> {
  ir: TIr;
  diagnostics: Diagnostic[];
}
