import {
  buildBaseIr,
  consumeLeadingNonHeader,
  ensureNode,
  makeError,
  preprocessArchSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
  tryConsumeSharedLine,
  withComment,
} from './shared.ts';
import type { PreprocessedArchSource } from './shared.ts';
import type { ArchitectureSystemsParseResult, PacketBlockIR, PacketIR } from './types.ts';

const PACKET_BLOCK_RE = /^(?:(\d+)(?:-(\d+))?|\+(\d+))\s*:\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')$/;

export function parsePacket(
  source: string,
  preInput?: PreprocessedArchSource,
): ArchitectureSystemsParseResult<PacketIR> {
  const pre = preInput ?? preprocessArchSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: PacketIR = {
    ...buildBaseIr('packet', 'packet', 'packet', pre.envelope, false),
    blocks: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing packet diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const headerLine = pre.lines[headerIdx];
  const { code: headerCode, comment: headerComment } = stripTrailingComment(headerLine.trimmed);
  if (headerCode !== 'packet' && headerCode !== 'packet-beta') {
    diagnostics.push(
      makeError(
        headerLine.line,
        headerLine.col,
        `Expected 'packet' or 'packet-beta' header, found '${headerCode}'`,
        pre.bodyLineOffset,
      ),
    );
    return { ir, diagnostics };
  }
  ir.keyword = headerCode;
  ir.headerLine = headerComment
    ? `${headerLine.indent}${headerCode} ${headerComment}`
    : `${headerLine.indent}${headerCode}`;

  let lastBit = -1;
  let idx = headerIdx + 1;
  while (idx < pre.lines.length) {
    const nextIdx = tryConsumeSharedLine(
      pre.lines,
      idx,
      pre.bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowAcc: true },
    );
    if (nextIdx !== -1) {
      idx = nextIdx;
      continue;
    }

    const cur = pre.lines[idx];
    const { code, comment } = stripTrailingComment(cur.trimmed);
    const m = PACKET_BLOCK_RE.exec(code);
    if (!m) {
      diagnostics.push(makeError(cur.line, cur.col, `Invalid packet field syntax: '${code}'`, pre.bodyLineOffset));
      idx++;
      continue;
    }

    const hasRel = m[3] !== undefined;
    const rawStart = m[1] !== undefined ? Number(m[1]) : undefined;
    const rawEnd = m[2] !== undefined ? Number(m[2]) : undefined;
    const rawBits = m[3] !== undefined ? Number(m[3]) : undefined;
    const quoteChar: '"' | "'" = m[4] !== undefined ? '"' : "'";
    const label = (m[4] ?? m[5] ?? '').replace(/\\"/g, '"').replace(/\\'/g, "'");

    if (rawStart !== undefined && rawEnd !== undefined && rawEnd < rawStart) {
      diagnostics.push(
        makeError(
          cur.line,
          cur.col,
          `Packet block ${rawStart} - ${rawEnd} is invalid. End must be greater than start.`,
          pre.bodyLineOffset,
        ),
      );
      idx++;
      continue;
    }

    const start = hasRel ? lastBit + 1 : rawStart!;
    if (start !== lastBit + 1) {
      diagnostics.push(
        makeError(
          cur.line,
          cur.col,
          `Packet block ${start} - ${rawEnd ?? start} is not contiguous. It should start from ${lastBit + 1}.`,
          pre.bodyLineOffset,
        ),
      );
      idx++;
      continue;
    }
    if (rawBits === 0) {
      diagnostics.push(
        makeError(cur.line, cur.col, `Packet block ${start} is invalid. Cannot have a zero bit field.`, pre.bodyLineOffset),
      );
      idx++;
      continue;
    }

    const bits = hasRel ? rawBits! : rawEnd !== undefined ? rawEnd - start + 1 : 1;
    const end = hasRel ? start + bits - 1 : rawEnd ?? start;
    lastBit = end;

    const syntax: PacketBlockIR['syntax'] = hasRel ? 'relative' : rawEnd !== undefined ? 'range' : 'single';
    const rawSpec = hasRel ? `+${bits}` : syntax === 'range' ? `${start}-${end}` : `${start}`;
    const block: PacketBlockIR = { start, end, bits, label, quoteChar, syntax, rawSpec };
    const bIdx = ir.blocks.push(block) - 1;
    ensureNode(ir, `${start}-${end}`, label, { start, end, bits });
    ir.statements.push({
      kind: 'packetBlock',
      indent: cur.indent,
      inlineComment: comment,
      data: { index: bIdx },
    });
    idx++;
  }

  return { ir, diagnostics };
}

export function serializePacket(ir: PacketIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'packet');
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
    if (stmt.kind === 'packetBlock') {
      const b = ir.blocks[Number(stmt.data.index)];
      if (!b) continue;
      const spec = b.syntax === 'relative' ? `+${b.bits}` : b.syntax === 'range' ? `${b.start}-${b.end}` : `${b.start}`;
      const q = b.quoteChar || '"';
      const escaped = q === '"' ? b.label.replace(/"/g, '\\"') : b.label.replace(/'/g, "\\'");
      out.push(withComment(`${stmt.indent ?? '  '}${spec}: ${q}${escaped}${q}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
