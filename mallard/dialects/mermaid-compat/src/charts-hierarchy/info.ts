import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
  withComment,
} from './shared.ts';
import type { PreprocessedCharts } from './shared.ts';
import type { ChartsHierarchyParseResult, InfoIR } from './types.ts';

const INFO_HDR_RE = /^info(?:\s+(showInfo))?$/;

/** Parse Mermaid `info` diagram (`info`, `info showInfo`) into `InfoIR`. */
export function parseInfo(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<InfoIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: InfoIR = {
    ...buildBaseIr('info', 'info', 'info', pre.envelope, pre.trailingNewline, false),
    showInfo: false,
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing info diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  const hm = INFO_HDR_RE.exec(hdrCode);
  if (!hm) {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid info header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  if (hm[1]) ir.showInfo = true;
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  for (let i = headerIdx + 1; i < pre.lines.length; i++) {
    const cur = pre.lines[i];
    if (!cur.trimmed) {
      ir.statements.push({ kind: 'blank', data: {} });
      continue;
    }
    if (cur.trimmed.startsWith('%%{')) {
      const chunk = [cur.raw];
      if (!cur.trimmed.includes('}%%')) {
        while (++i < pre.lines.length) {
          chunk.push(pre.lines[i].raw);
          if (pre.lines[i].raw.includes('}%%')) break;
        }
      }
      ir.statements.push({ kind: 'directive', data: { text: chunk.join('\n') } });
      continue;
    }
    if (cur.trimmed.startsWith('%%')) {
      ir.statements.push({ kind: 'comment', data: { text: cur.raw } });
      continue;
    }
    const { code, comment } = stripTrailingComment(cur.trimmed);
    if (code === 'showInfo') {
      ir.showInfo = true;
      ir.statements.push({ kind: 'infoShow', indent: cur.indent, inlineComment: comment, data: {} });
      continue;
    }
    diagnostics.push(makeError(cur.line, cur.col, `Unexpected info statement '${code}'`, pre.bodyLineOffset));
  }

  return { ir, diagnostics };
}

/** Serialize `InfoIR` back to lossless, byte-idempotent Mermaid `info` source. */
export function serializeInfo(ir: InfoIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || 'info');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    if (stmt.kind === 'infoShow') {
      out.push(withComment(`${stmt.indent ?? '  '}showInfo`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
