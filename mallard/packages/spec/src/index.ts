export type {
  AliasNormalizationResult,
  CommentLine,
  NodeSpec,
  EdgeSpec,
  Diagnostic,
  DiagnosticCode,
  DialectCodec,
  DialectRegistry,
  DialectTable,
  LexResult,
  MallardDialectCodec,
  OpaqueDiagramIR,
  ParseResult,
  Severity,
  SourcePos,
  SourceSpan,
  Token,
  TokenKind,
} from './types.ts';

export {
  createDiagnostic,
  DIAGNOSTIC_CODES,
  formatDiagnostic,
  hasErrors,
  SPEC_DIAGNOSTIC_CODES,
  MATH_DIAGNOSTIC_CODES,
  TOPOLOGY_DIAGRAM_IDS,
  TOPOLOGY_ERROR_CODES,
  UPSTREAM_DIAGRAM_IDS,
} from './diagnostics.ts';

export type { KeywordLocation } from './keywords.ts';
export {
  extractDiagramKeyword,
  findKeywordLocation,
  FORWARD_ALIASES,
  normalizeAlias,
} from './keywords.ts';

export { lex } from './lexer.ts';
export { parseOpaque, serializeOpaque } from './opaque.ts';
export { createDialectRegistry } from './registry.ts';
export type { SchemaName } from './schemas.ts';
export { loadSchema, SCHEMA_IDS, SCHEMA_NAMES, schemaPath } from './schemas.ts';

export const MATH_DIAGRAM_IDS = Object.freeze([
  'commutativeDiagram', 'hasseDiagram', 'mathPlot', 'vennDiagram',
  'proofTree', 'phasePortrait', 'markovChain',
] as const);
export type MathKind = typeof MATH_DIAGRAM_IDS[number];
export { conforms, deepFreeze, canonicalJson } from './check.ts';
export { matchesMathSchema } from './schemas.ts';
