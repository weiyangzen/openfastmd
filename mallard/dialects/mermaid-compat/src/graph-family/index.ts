import { findKeywordLocation } from '@mallard/spec';
import { parseClass, serializeClass } from './class_diagram.ts';
import { parseEr, serializeEr } from './er.ts';
import { parseFlowchart } from './flowchart_parse.ts';
import { serializeFlowchart } from './flowchart_serialize.ts';
import { buildEmptyIr, makeError, preprocessSource } from './shared.ts';
import { parseState, serializeState } from './state.ts';
import type { GraphFamilyIR, GraphFamilyParseResult } from './types.ts';

export type {
  ClassAssignDecl,
  ClassDefDecl,
  ClassMemberSpec,
  ClickDecl,
  ErAttributeSpec,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyId,
  GraphFamilyIR,
  GraphFamilyParseResult,
  GraphNodeIR,
  LinkStyleDecl,
  NoteDecl,
  StatementKind,
  StyleDecl,
  SubgraphIR,
} from './types.ts';

export { parseClass, serializeClass } from './class_diagram.ts';
export { parseEr, serializeEr } from './er.ts';
export { parseFlowchart } from './flowchart_parse.ts';
export { serializeFlowchart } from './flowchart_serialize.ts';
export { parseState, serializeState } from './state.ts';
export { isValidFlowchartShapeName, VALID_V11_SHAPES } from './shapes.ts';

export const diagramIds: readonly string[] = Object.freeze([
  'flowchart',
  'flowchart-v2',
  'state',
  'stateDiagram',
  'class',
  'classDiagram',
  'er',
]);

/**
 * Parse any Mermaid graph-family diagram (`graph`/`flowchart`/`flowchart-elk`,
 * `stateDiagram`/`stateDiagram-v2`, `classDiagram`/`classDiagram-v2`, `erDiagram`)
 * into a `@mallard/core`-compatible `GraphFamilyIR` with 1-based diagnostics.
 */
export function parse(source: string): GraphFamilyParseResult {
  const pre = preprocessSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (kw === 'graph' || kw === 'flowchart' || kw === 'flowchart-elk') {
    return parseFlowchart(source, pre);
  }
  if (kw === 'stateDiagram' || kw === 'stateDiagram-v2') {
    return parseState(source, pre);
  }
  if (kw === 'classDiagram' || kw === 'classDiagram-v2') {
    return parseClass(source, pre);
  }
  if (kw === 'erDiagram') {
    return parseEr(source, pre);
  }

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw
        ? `Unsupported or invalid graph-family diagram keyword '${kw}'`
        : 'Missing graph-family diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: buildEmptyIr('flowchart-v2', kw, pre.envelope),
    diagnostics,
  };
}

/** Serialize any `GraphFamilyIR` back to lossless, idempotent Mermaid source. */
export function serialize(ir: GraphFamilyIR): string {
  switch (ir.type) {
    case 'flowchart':
    case 'flowchart-v2':
      return serializeFlowchart(ir);
    case 'state':
    case 'stateDiagram':
      return serializeState(ir);
    case 'class':
    case 'classDiagram':
      return serializeClass(ir);
    case 'er':
      return serializeEr(ir);
    default:
      return serializeFlowchart(ir);
  }
}
