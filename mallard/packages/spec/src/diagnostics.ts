import type { Diagnostic, DiagnosticCode, Severity } from './types.ts';

export const TOPOLOGY_ERROR_CODES: Readonly<Record<string, string>> = Object.freeze({
  E_TREE_MULTIPLE_PARENTS: 'tree: a node id appears under two different parents (single-parent invariant)',
  E_TREE_MULTIPLE_ROOTS: "tree: more than one top-level node without 'forest: true' (unique root)",
  E_MERKLE_MISMATCH: 'tree mode merkle: an internal node digest differs from sha256 over the concatenated lowercase hex digests of its children in source order',
  E_BT_PARALLEL_THRESHOLD: 'behaviorTree parallel(m/n): requires 1 <= m <= n and n == number of children',
  E_BT_DECORATOR_ARITY: 'behaviorTree decorator (retry/timeout/inverter/guard/humanGate) must have exactly one child',
  E_BT_EMPTY_CONTROL: 'behaviorTree control node (seq/fallback/parallel/reactive*) without children',
  E_BT_STATUS_INVALID: 'behaviorTree status outside idle|running|success|failure|blocked_human',
  E_SEARCH_NEGATIVE_VISITS: 'searchTree visit count N < 0',
  E_SEARCH_PRIOR_RANGE: 'searchTree prior P outside [0,1]',
  E_SEARCH_STATUS_INVALID: 'searchTree status outside active|expanded|pruned|terminal|verified|refuted',
  E_MATRIX_NOT_SQUARE: 'matrix kinds adjacency/dsm/transition with |rows| != |cols|',
  E_MATRIX_DIMENSION: 'matrix dense row length differs from the declared axis count',
  E_ROW_STOCHASTIC: 'matrix with rowStochastic: true whose row sum differs from 1 by more than 1e-6',
  E_MATRIX_NOT_SYMMETRIC: 'matrix with symmetric: true and M[i][j] != M[j][i]',
  E_MATRIX_UNKNOWN_AXIS: 'matrix sparse entry naming an axis that is not declared',
  E_DAG_CYCLE: 'dag family: directed cycle (Kahn witness fails)',
  E_HASSE_TRANSITIVE_EDGE: 'dag hasse/lattice: edge u->w while u->v->w exists (transitive reduction violated)',
  E_CAUSAL_UNKNOWN_INTERVENTION: 'dag causal: do(X=x) names an undeclared variable',
  E_HYPEREDGE_EMPTY: 'hypergraph: hyperedge with no endpoints',
  E_HYPEREDGE_UNKNOWN_VERTEX: 'hypergraph: hyperedge endpoint not declared as a vertex',
  E_BIPARTITE_COLORING: 'hypergraph bipartite: graph is not 2-colourable',
  E_PETRI_NOT_BIPARTITE: 'petriNet: arc place->place or transition->transition',
  E_PETRI_NEGATIVE_TOKENS: 'petriNet: place with tokens < 0',
  E_PORT_TYPE_MISMATCH: 'wiringDiagram: wire joins ports of different types',
  E_PORT_UNKNOWN: 'wiringDiagram: wire endpoint names an undeclared box port',
});

export const SPEC_DIAGNOSTIC_CODES = Object.freeze({
  E_UNCLOSED_BRACKET: 'E_UNCLOSED_BRACKET',
  E_UNMATCHED_BRACKET: 'E_UNMATCHED_BRACKET',
  E_UNCLOSED_STRING: 'E_UNCLOSED_STRING',
  E_SYNTAX: 'E_SYNTAX',
  W_UNKNOWN_DIAGRAM: 'W_UNKNOWN_DIAGRAM',
  W_ALIAS_NOT_UPSTREAM: 'W_ALIAS_NOT_UPSTREAM',
  W_SIDECAR_RESERVED: 'W_SIDECAR_RESERVED',
  W_UNSUPPORTED_CLAUSE: 'W_UNSUPPORTED_CLAUSE',
} as const);

export const MATH_DIAGNOSTIC_CODES = Object.freeze([
  'E_MATH_SYNTAX', 'E_MATH_LIMIT', 'E_MATH_REF', 'E_MATH_DUPLICATE', 'E_MATH_CANCELLED',
  'E_COMM_CELL', 'E_COMM_ARROW', 'E_COMM_CORNER', 'E_COMM_LAYOUT', 'E_HASSE_TRANSITIVE_EDGE',
  'I_HASSE_REDUCED', 'E_ORDER_BOUND', 'E_MATH_DOMAIN', 'W_CURVE_GAP', 'W_CRITICAL_LIMIT',
  'E_PLOT_EMPTY', 'E_SET_RELATION', 'E_SET_EMPTY', 'E_PROOF_MARK', 'E_PROOF_LAYOUT',
  'E_ROW_STOCHASTIC', 'E_MARKOV_PROB', 'E_MARKOV_LAYOUT',
] as const);

export const DIAGNOSTIC_CODES: Readonly<Record<string, string>> = Object.freeze({
  ...SPEC_DIAGNOSTIC_CODES,
  ...Object.fromEntries(MATH_DIAGNOSTIC_CODES.map(k => [k,k])),
  ...Object.fromEntries(Object.keys(TOPOLOGY_ERROR_CODES).map((k) => [k, k])),
});

export const UPSTREAM_DIAGRAM_IDS: readonly string[] = Object.freeze([
  'architecture', 'block', 'c4', 'class', 'classDiagram', 'er',
  'flowchart', 'flowchart-v2', 'gantt', 'gitGraph', 'info', 'ishikawa',
  'journey', 'kanban', 'mindmap', 'packet', 'pie', 'quadrantChart',
  'radar', 'requirement', 'sankey', 'sequence', 'state', 'stateDiagram',
  'timeline', 'treemap', 'treeView', 'venn', 'wardley-beta', 'xychart',
]);

export const TOPOLOGY_DIAGRAM_IDS: readonly string[] = Object.freeze([
  'behaviorTree', 'dag', 'hypergraph', 'matrix',
  'petriNet', 'searchTree', 'tree', 'wiringDiagram',
]);

/** Build a normalized Diagnostic record. */
export function createDiagnostic(
  code: DiagnosticCode,
  severity: Severity,
  line: number,
  column: number,
  message: string,
): Diagnostic {
  return { code, severity, line, column, message };
}

/** Format a diagnostic as `<code> <line>:<column> <message>`. */
export function formatDiagnostic(diag: Diagnostic): string {
  return `${diag.code} ${diag.line}:${diag.column} ${diag.message}`;
}

/** Return true if any diagnostic has severity `'error'`. */
export function hasErrors(diagnostics: readonly Diagnostic[]): boolean {
  return diagnostics.some((d) => d.severity === 'error');
}
