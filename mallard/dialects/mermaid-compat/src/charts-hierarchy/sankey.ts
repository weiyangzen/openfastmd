import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  parseStrictNumber,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
} from './shared.ts';
import type { PreprocessedCharts } from './shared.ts';
import type { ChartsHierarchyParseResult, SankeyIR, SankeyLinkIR } from './types.ts';

function parseCsv3(line: string): { fields: Array<{ value: string; raw: string }>; error?: string } {
  const fields: Array<{ value: string; raw: string }> = [];
  let i = 0;
  while (i <= line.length) {
    if (line[i] === '"') {
      const start = i++;
      let val = '';
      let closed = false;
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') {
            val += '"';
            i += 2;
          } else {
            i++;
            closed = true;
            break;
          }
        } else {
          val += line[i++];
        }
      }
      if (!closed) return { fields, error: 'Unclosed quoted CSV field in sankey row' };
      const raw = line.slice(start, i);
      while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
      if (i < line.length && line[i] !== ',') return { fields, error: 'Unexpected characters after closing quote in sankey row' };
      fields.push({ value: val, raw });
      if (i < line.length && line[i] === ',') {
        i++;
        continue;
      }
      break;
    } else {
      const start = i;
      while (i < line.length && line[i] !== ',') i++;
      const raw = line.slice(start, i);
      fields.push({ value: raw, raw });
      if (i < line.length && line[i] === ',') {
        i++;
        continue;
      }
      break;
    }
  }
  return { fields };
}

/** Parse Mermaid `sankey` / `sankey-beta` diagram into structured `SankeyIR`. */
export function parseSankey(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<SankeyIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: SankeyIR = {
    ...buildBaseIr('sankey', 'sankey', 'sankey', pre.envelope, pre.trailingNewline, true),
    links: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing sankey header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const hdrText = hdr.trimmed;
  if (hdrText !== 'sankey' && hdrText !== 'sankey-beta') {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid sankey header '${hdrText}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hdrText;
  ir.headerLine = hdr.raw;

  const seenNodes = new Set<string>();
  const addNode = (id: string): void => {
    if (!seenNodes.has(id)) {
      seenNodes.add(id);
      ir.nodes.push({ id, label: id });
    }
  };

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

    const csv = parseCsv3(cur.trimmed);
    if (csv.error || csv.fields.length !== 3) {
      diagnostics.push(
        makeError(
          cur.line,
          cur.col,
          csv.error ?? `Sankey row must have 3 CSV columns (found ${csv.fields.length})`,
          pre.bodyLineOffset,
        ),
      );
      continue;
    }
    const [fSrc, fDst, fVal] = csv.fields;
    const numVal = parseStrictNumber(fVal.value);
    const link: SankeyLinkIR = {
      source: fSrc.value,
      target: fDst.value,
      value: numVal ?? Number.NaN,
      rawSource: fSrc.raw,
      rawTarget: fDst.raw,
      rawValue: fVal.raw,
    };
    const lIdx = ir.links.push(link) - 1;
    addNode(link.source);
    addNode(link.target);
    ir.edges.push({ from: link.source, to: link.target, weight: Number.isFinite(link.value) ? link.value : 0 });
    ir.statements.push({ kind: 'sankeyLink', indent: cur.indent, data: { index: lIdx } });
  }

  if (ir.links.length === 0) {
    diagnostics.push(makeError(hdr.line, hdr.col, 'Sankey diagram must contain at least one CSV link row', pre.bodyLineOffset));
  }

  return { ir, diagnostics };
}

/** Serialize `SankeyIR` back to lossless, byte-idempotent Mermaid `sankey` source. */
export function serializeSankey(ir: SankeyIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'sankey');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    if (stmt.kind === 'sankeyLink') {
      const l = ir.links[Number(stmt.data.index)];
      if (!l) continue;
      const valStr = Number.isFinite(l.value) && Number(l.rawValue) === l.value ? l.rawValue : Number.isNaN(l.value) ? l.rawValue : String(l.value);
      out.push(`${stmt.indent ?? ''}${l.rawSource},${l.rawTarget},${valStr}`);
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
