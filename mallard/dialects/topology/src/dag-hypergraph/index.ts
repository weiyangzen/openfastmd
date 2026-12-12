import { findKeywordLocation } from '@mallard/spec';
import {
  fromIncidenceMatrix,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
} from '@mallard/core';
import { DAG_KEYWORDS, parseDag, serializeDag } from './dag.ts';
import {
  backdoorPaths,
  computeDagAnalysis,
  isDSeparated,
  isValidAdjustmentSet,
  join,
  meet,
  openPaths,
} from './dag_analysis.ts';
import { HYPERGRAPH_KEYWORDS, parseHypergraph, serializeHypergraph } from './hypergraph.ts';
import { makeError, preprocessSource } from './shared.ts';
import type {
  DagDialectIR,
  DagHypergraphDiagramId,
  DagHypergraphIR,
  DagHypergraphParseResult,
  HypergraphDialectIR,
} from './types.ts';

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
  Diagnostic,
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
  SourcePos,
  SourceSpan,
} from './types.ts';

export { DAG_KEYWORDS, parseDag, serializeDag } from './dag.ts';
export { HYPERGRAPH_KEYWORDS, parseHypergraph, serializeHypergraph } from './hypergraph.ts';
export {
  backdoorPaths,
  computeDagAnalysis,
  isDSeparated,
  isValidAdjustmentSet,
  join,
  meet,
  openPaths,
} from './dag_analysis.ts';
export {
  fromIncidenceMatrix,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
};

export const diagramIds: readonly DagHypergraphDiagramId[] = Object.freeze([
  'dag',
  'hypergraph',
]);

export const DAG_HYPERGRAPH_KEYWORDS: readonly string[] = Object.freeze([
  ...DAG_KEYWORDS,
  ...HYPERGRAPH_KEYWORDS,
]);

/**
 * Parse any DAG-family (`dag`, `poset`, `causalDag`, `hasse`, `lattice`) or
 * hypergraph-family (`hypergraph`, `bipartite`, `factorGraph`) diagram into a
 * `@mallard/core`-compatible IR with 1-based line/column diagnostics.
 */
export function parse(source: string): DagHypergraphParseResult {
  const pre = preprocessSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (DAG_KEYWORDS.includes(kw)) {
    return parseDag(source, pre);
  }
  if (HYPERGRAPH_KEYWORDS.includes(kw)) {
    return parseHypergraph(source, pre);
  }

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw
        ? `Unsupported or invalid dag/hypergraph diagram keyword '${kw}'`
        : 'Missing dag/hypergraph diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: {
      type: 'dag',
      keyword: kw || 'dag',
      mode: 'dependency',
      nodes: [],
      edges: [],
      envelope: pre.envelope,
    },
    diagnostics,
  };
}

/** Serialize any `DagIR` or `HypergraphIR` back into lossless, byte-idempotent Mallard text. */
export function serialize(ir: DagHypergraphIR): string {
  switch (ir.type) {
    case 'dag':
      return serializeDag(ir as DagDialectIR);
    case 'hypergraph':
      return serializeHypergraph(ir as HypergraphDialectIR);
    default:
      throw new Error(
        `Unsupported dag/hypergraph IR type '${String((ir as { type?: unknown })?.type)}'`,
      );
  }
}
