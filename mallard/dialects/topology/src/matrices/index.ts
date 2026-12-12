import { reorder as coreReorder } from '@mallard/core';
import type { MatrixIR, ReorderKind, ReorderOptions, ReorderResult } from '@mallard/core';
import { parseMatrix } from './parser.ts';
import { serializeMatrix } from './serializer.ts';
import { matrixLinkage } from './linkage.ts';
import type { MatrixDialectIR, MatrixLinkageResult, MatrixParseResult } from './types.ts';

export type {
  Diagnostic,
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
  SourcePos,
  SourceSpan,
} from './types.ts';

export {
  MATRIX_KIND_ALIASES,
  MATRIX_KEYWORD_KIND,
  MATRIX_KINDS,
  ORDER_KIND_ALIASES,
} from './syntax.ts';

export { matrixLinkage } from './linkage.ts';

/** Supported topology family identifier(s) for `@mallard/topology`. */
export const diagramIds: readonly string[] = Object.freeze(['matrix']);

/** Parse Mallard `matrix` source into a `@mallard/core`-compatible `MatrixIR` with 1-based diagnostics. */
export function parse(source: string): MatrixParseResult {
  return parseMatrix(source);
}

/** Serialize a `MatrixIR` or `MatrixDialectIR` back into lossless, byte-idempotent Mallard source. */
export function serialize(ir: MatrixIR | MatrixDialectIR): string {
  return serializeMatrix(ir);
}

/**
 * Reorder a `MatrixIR` using `@mallard/core`'s `reorder()` (`topological`, `rcm`, `spectral`, or `manual`).
 * Defaults to the matrix's declared `order` directive (or `'topological'`) and respects
 * `manualOrder` / `mallard.canvas.matrixOrder` when `kind === 'manual'`.
 */
export function reorder(
  ir: MatrixIR | MatrixDialectIR,
  kind?: ReorderKind,
  opts?: ReorderOptions,
): ReorderResult {
  const m = ir as MatrixDialectIR;
  const effectiveKind: ReorderKind = kind ?? m.order ?? 'topological';
  const manualOrder =
    opts?.order ?? m.manualOrder ?? m.envelope?.mallard?.canvas?.matrixOrder;
  return coreReorder(
    ir,
    effectiveKind,
    manualOrder !== undefined ? { order: manualOrder } : opts,
  );
}

export { reorder as reorderMatrix };
