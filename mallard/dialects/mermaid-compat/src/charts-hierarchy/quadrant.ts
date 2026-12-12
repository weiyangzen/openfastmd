import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  parseStrictNumber,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  splitCommaArgs,
  stripMatchingQuotes,
  stripTrailingComment,
  tryConsumeSharedLine,
  withComment,
} from './shared.ts';
import type { PreprocessedCharts } from './shared.ts';
import type { ChartsHierarchyParseResult, QuadrantIR, QuadrantPointIR } from './types.ts';

const ALLOWED_POINT_STYLES = new Set(['color', 'radius', 'stroke-color', 'stroke-width']);
const POINT_RE = /^(.+?)(?::::([^\s:]+))?\s*:\s*\[\s*([^,\]]+)\s*,\s*([^,\]]+)\s*\](?:\s+(.*))?$/;

function splitAxisArrow(raw: string): { left: string; right?: string; hasArrow: boolean } {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length - 2; i++) {
    const ch = raw[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (raw.startsWith('-->', i)) {
      return {
        left: raw.slice(0, i).trim(),
        right: raw.slice(i + 3).trim(),
        hasArrow: true,
      };
    }
  }
  return { left: raw.trim(), hasArrow: false };
}

function validateQuadStyles(rawStyles: string): string | null {
  for (const part of splitCommaArgs(rawStyles)) {
    const colon = part.indexOf(':');
    if (colon === -1) return `Invalid quadrant style property '${part}'`;
    const key = part.slice(0, colon).trim().toLowerCase();
    const val = part.slice(colon + 1).trim();
    if (!ALLOWED_POINT_STYLES.has(key)) return `style named '${key}' is not supported`;
    if (key === 'radius' && parseStrictNumber(val) === null) return `Invalid radius '${val}'`;
  }
  return null;
}

/** Parse Mermaid `quadrantChart` diagram into structured `QuadrantIR`. */
export function parseQuadrant(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<QuadrantIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: QuadrantIR = {
    ...buildBaseIr('quadrantChart', 'quadrantChart', 'quadrantChart', pre.envelope, pre.trailingNewline, false),
    quadrants: {},
    points: [],
    classDefs: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing quadrantChart header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  if (hdrCode !== 'quadrantChart') {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid quadrantChart header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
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
    const err = (msg: string): void => {
      diagnostics.push(makeError(cur.line, cur.col, msg, pre.bodyLineOffset));
    };

    const axisM = /^(x-axis|y-axis)\s+(.+)$/.exec(code);
    if (axisM) {
      const parsed = splitAxisArrow(axisM[2]);
      if (!parsed.left) {
        err(`Missing ${axisM[1]} label`);
        continue;
      }
      const axisObj = {
        left: stripMatchingQuotes(parsed.left).value,
        ...(parsed.hasArrow ? { right: stripMatchingQuotes(parsed.right ?? '').value } : {}),
        hasArrow: parsed.hasArrow,
      };
      if (axisM[1] === 'x-axis') ir.xAxis = axisObj;
      else ir.yAxis = axisObj;
      ir.statements.push({
        kind: 'quadAxis',
        indent: cur.indent,
        inlineComment: comment,
        data: { axis: axisM[1], raw: axisM[2] },
      });
      continue;
    }

    const quadM = /^quadrant-([1-4])\s+(.+)$/.exec(code);
    if (quadM) {
      const qNum = Number(quadM[1]);
      ir.quadrants[qNum] = stripMatchingQuotes(quadM[2]).value;
      ir.statements.push({
        kind: 'quadLabel',
        indent: cur.indent,
        inlineComment: comment,
        data: { num: qNum, raw: quadM[2] },
      });
      continue;
    }

    const clsM = /^classDef\s+([^\s]+)\s+(.+)$/.exec(code);
    if (clsM) {
      const styleErr = validateQuadStyles(clsM[2]);
      if (styleErr) {
        err(styleErr);
        continue;
      }
      const cIdx = ir.classDefs.push({ id: clsM[1], rawStyles: clsM[2] }) - 1;
      ir.statements.push({
        kind: 'quadClassDef',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: cIdx },
      });
      continue;
    }

    const ptM = POINT_RE.exec(code);
    if (ptM) {
      const x = parseStrictNumber(ptM[3]);
      const y = parseStrictNumber(ptM[4]);
      if (x === null || y === null || x < 0 || x > 1 || y < 0 || y > 1) {
        err(`Quadrant point '${ptM[1].trim()}' coordinates must be within [0, 1]`);
        continue;
      }
      if (ptM[5]) {
        const styleErr = validateQuadStyles(ptM[5]);
        if (styleErr) {
          err(styleErr);
          continue;
        }
      }
      const rawLabel = ptM[1].trim();
      const label = stripMatchingQuotes(rawLabel).value;
      const point: QuadrantPointIR = {
        label,
        rawLabel,
        ...(ptM[2] ? { className: ptM[2] } : {}),
        x,
        y,
        rawX: ptM[3].trim(),
        rawY: ptM[4].trim(),
        ...(ptM[5] ? { rawStyles: ptM[5] } : {}),
      };
      const pIdx = ir.points.push(point) - 1;
      ir.nodes.push({ id: label, label, attrs: { x, y, ...(point.className ? { className: point.className } : {}) } });
      ir.statements.push({
        kind: 'quadPoint',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: pIdx },
      });
      continue;
    }

    err(`Unrecognized quadrantChart statement '${code}'`);
  }

  return { ir, diagnostics };
}

/** Serialize `QuadrantIR` back to lossless, byte-idempotent Mermaid `quadrantChart` source. */
export function serializeQuadrant(ir: QuadrantIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || 'quadrantChart');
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
    const ind = stmt.indent ?? '  ';
    if (stmt.kind === 'quadAxis') {
      out.push(withComment(`${ind}${String(stmt.data.axis)} ${String(stmt.data.raw)}`, stmt.inlineComment));
    } else if (stmt.kind === 'quadLabel') {
      out.push(withComment(`${ind}quadrant-${String(stmt.data.num)} ${String(stmt.data.raw)}`, stmt.inlineComment));
    } else if (stmt.kind === 'quadClassDef') {
      const c = ir.classDefs[Number(stmt.data.index)];
      if (c) out.push(withComment(`${ind}classDef ${c.id} ${c.rawStyles}`, stmt.inlineComment));
    } else if (stmt.kind === 'quadPoint') {
      const p = ir.points[Number(stmt.data.index)];
      if (!p) continue;
      const cls = p.className ? `:::${p.className}` : '';
      const xStr = Number(p.rawX) === p.x ? p.rawX : String(p.x);
      const yStr = Number(p.rawY) === p.y ? p.rawY : String(p.y);
      const tail = p.rawStyles ? ` ${p.rawStyles}` : '';
      out.push(withComment(`${ind}${p.rawLabel}${cls}: [${xStr}, ${yStr}]${tail}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
