import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from './diagnostics.ts';
import { findKeywordLocation } from './keywords.ts';
import type { OpaqueDiagramIR, ParseResult } from './types.ts';

/**
 * Losslessly parse an unknown or unregistered diagram block as `OpaqueDiagramIR`.
 * Emits `W_UNKNOWN_DIAGRAM` at the keyword line and zero errors.
 */
export function parseOpaque(source: string): ParseResult<OpaqueDiagramIR> {
  const loc = findKeywordLocation(source);
  const keyword = loc?.keyword ?? '';
  const line = loc?.line ?? 1;
  const column = loc?.column ?? 1;
  return {
    ir: { type: 'opaque', keyword, source },
    diagnostics: [
      createDiagnostic(
        SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM,
        'warning',
        line,
        column,
        keyword ? `Unknown diagram keyword "${keyword}" preserved losslessly as opaque.` : 'Unknown diagram preserved losslessly as opaque.',
      ),
    ],
  };
}

/** Serialize an `OpaqueDiagramIR` back to its byte-identical source text. */
export function serializeOpaque(ir: OpaqueDiagramIR): string {
  return ir.source;
}
