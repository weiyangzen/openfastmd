import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  parseStrictNumber,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripMatchingQuotes,
  stripTrailingComment,
  tryConsumeSharedLine,
  withComment,
} from './shared.ts';
import type { PreprocessedCharts } from './shared.ts';
import type { ChartsHierarchyParseResult, PieIR, PieSliceIR } from './types.ts';

const PIE_HEADER_RE = /^pie(?:\s+(showData))?(?:\s+title(?:\s+(.*)|()))?$/;
const PIE_SLICE_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*:\s*([^\s]+)$/;

/** Parse Mermaid `pie` diagram into structured `PieIR`. */
export function parsePie(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<PieIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: PieIR = {
    ...buildBaseIr('pie', 'pie', 'pie', pre.envelope, pre.trailingNewline, false),
    showData: false,
    sections: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing pie diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  const hm = PIE_HEADER_RE.exec(hdrCode);
  if (!hm) {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid pie header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.showData = Boolean(hm[1]);
  if (hm[2] !== undefined) ir.title = hm[2].trim();
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  for (let i = headerIdx + 1; i < pre.lines.length; i++) {
    const nextIdx = tryConsumeSharedLine(pre.lines, i, pre.bodyLineOffset, ir, diagnostics, ir.statements, {
      allowTitle: true,
      allowAcc: true,
    });
    if (nextIdx !== -1) {
      i = nextIdx - 1;
      continue;
    }

    const cur = pre.lines[i];
    const { code, comment } = stripTrailingComment(cur.trimmed);
    const sm = PIE_SLICE_RE.exec(code);
    if (!sm) {
      diagnostics.push(makeError(cur.line, cur.col, `Invalid pie slice '${code}'`, pre.bodyLineOffset));
      continue;
    }

    const { value: label, quote } = stripMatchingQuotes(sm[1]);
    const val = parseStrictNumber(sm[2]);
    if (val === null) {
      diagnostics.push(makeError(cur.line, cur.col, `Invalid numeric value '${sm[2]}' in pie slice`, pre.bodyLineOffset));
      continue;
    }
    if (val < 0) {
      diagnostics.push(makeError(cur.line, cur.col, `Negative value ${val} is not allowed in pie charts`, pre.bodyLineOffset));
      continue;
    }

    const slice: PieSliceIR = { label, value: val, rawValue: sm[2], quote: quote ?? '"' };
    const sliceIdx = ir.sections.push(slice) - 1;
    ir.nodes.push({ id: label, label, attrs: { value: val } });
    ir.statements.push({
      kind: 'pieSlice',
      indent: cur.indent,
      inlineComment: comment,
      data: { index: sliceIdx, colonPad: sm[0].includes(' : ') ? ' : ' : ': ' },
    });
  }

  return { ir, diagnostics };
}

/** Serialize `PieIR` back to lossless, byte-idempotent Mermaid `pie` source. */
export function serializePie(ir: PieIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || 'pie');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    if (stmt.kind === 'pieSlice') {
      const s = ir.sections[Number(stmt.data.index)];
      if (!s) continue;
      const valStr = Number(s.rawValue) === s.value ? s.rawValue : String(s.value);
      const sep = String(stmt.data.colonPad ?? ' : ');
      out.push(withComment(`${stmt.indent ?? '  '}${s.quote}${s.label}${s.quote}${sep}${valStr}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
