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
import type { ChartsHierarchyParseResult, RadarAxisIR, RadarCurveIR, RadarIR } from './types.ts';

const AXIS_ITEM_RE = /^([A-Za-z0-9_-]+)(?:\[\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]+)\s*\])?$/;
const CURVE_HDR_RE = /^curve\s+([A-Za-z0-9_-]+)(?:\s*\[\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]+)\s*\])?\s*\{([\s\S]*)$/;
const KV_ENTRY_RE = /^([A-Za-z0-9_-]+)(?:\s*:\s*|\s+)([+-]?(?:\d+\.?\d*|\.\d+))$/;

/** Parse Mermaid `radar-beta` (and forward alias `radar`) into `RadarIR`. */
export function parseRadar(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<RadarIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: RadarIR = {
    ...buildBaseIr('radar', 'radar-beta', 'radar-beta', pre.envelope, pre.trailingNewline, false),
    axes: [],
    curves: [],
    options: { showLegend: true, ticks: 5, max: null, min: 0, graticule: 'circle' },
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing radar diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  if (hdrCode !== 'radar-beta' && hdrCode !== 'radar') {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid radar header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hdrCode;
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

    if (/^axis(?:\s|$)/.test(code)) {
      const rest = code.slice(4).trim();
      if (!rest) {
        err('radar axis statement requires at least one axis');
        continue;
      }
      const items = splitCommaArgs(rest);
      const parsed: RadarAxisIR[] = [];
      let bad = false;
      for (const item of items) {
        const am = AXIS_ITEM_RE.exec(item);
        if (!am) {
          err(`Invalid radar axis item '${item}'`);
          bad = true;
          break;
        }
        const bracket = am[2] ? stripMatchingQuotes(am[2]) : undefined;
        parsed.push({
          name: am[1],
          label: bracket ? bracket.value : am[1],
          hasLabelBracket: Boolean(am[2]),
          ...(bracket?.quote ? { bracketQuote: bracket.quote } : {}),
        });
      }
      if (bad) continue;
      const startIdx = ir.axes.length;
      ir.axes.push(...parsed);
      ir.statements.push({
        kind: 'radarAxis',
        indent: cur.indent,
        inlineComment: comment,
        data: { startIdx, count: parsed.length, raw: rest },
      });
      continue;
    }

    if (/^curve(?:\s|$)/.test(code)) {
      const cm = CURVE_HDR_RE.exec(code);
      if (!cm) {
        err(`Invalid radar curve declaration '${code}'`);
        continue;
      }
      const rawLines = [cur.raw];
      let inner = cm[3];
      let closed = inner.includes('}');
      while (!closed && i + 1 < pre.lines.length) {
        i++;
        rawLines.push(pre.lines[i].raw);
        const lineClean = stripTrailingComment(pre.lines[i].raw).code;
        inner += '\n' + lineClean;
        if (lineClean.includes('}')) {
          closed = true;
          break;
        }
      }
      if (!closed) {
        err(`Unclosed radar curve '${cm[1]}' block`);
        continue;
      }
      const closePos = inner.lastIndexOf('}');
      const afterClose = inner.slice(closePos + 1).trim();
      if (afterClose) {
        err(`Unexpected trailing text '${afterClose}' after radar curve`);
        continue;
      }
      const bodyStr = inner.slice(0, closePos);
      const parts = splitCommaArgs(bodyStr.replace(/\n/g, ',')).filter((p) => p.length > 0);
      if (parts.length === 0) {
        err(`Radar curve '${cm[1]}' must have at least one value`);
        continue;
      }
      let mode: 'positional' | 'keyed' | null = null;
      const posVals: number[] = [];
      const keyedMap = new Map<string, number>();
      let bad = false;
      for (const p of parts) {
        const num = parseStrictNumber(p);
        if (num !== null) {
          if (mode === 'keyed') {
            err(`Cannot mix positional and keyed values in radar curve '${cm[1]}'`);
            bad = true;
            break;
          }
          mode = 'positional';
          posVals.push(num);
          continue;
        }
        const kvm = KV_ENTRY_RE.exec(p);
        if (kvm) {
          if (mode === 'positional') {
            err(`Cannot mix positional and keyed values in radar curve '${cm[1]}'`);
            bad = true;
            break;
          }
          mode = 'keyed';
          keyedMap.set(kvm[1], Number(kvm[2]));
          continue;
        }
        err(`Invalid radar curve entry '${p}'`);
        bad = true;
        break;
      }
      if (bad) continue;

      const entries =
        mode === 'positional'
          ? posVals
          : ir.axes.map((ax) => keyedMap.get(ax.name) ?? 0);
      const bracket = cm[2] ? stripMatchingQuotes(cm[2]) : undefined;
      const curve: RadarCurveIR = {
        name: cm[1],
        label: bracket ? bracket.value : cm[1],
        hasLabelBracket: Boolean(cm[2]),
        ...(bracket?.quote ? { bracketQuote: bracket.quote } : {}),
        entries,
        rawEntries: bodyStr,
        multiline: rawLines.length > 1,
      };
      const cIdx = ir.curves.push(curve) - 1;
      ir.statements.push({
        kind: 'radarCurve',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: cIdx, rawLines },
      });
      continue;
    }

    const optM = /^(showLegend|ticks|max|min|graticule)\s+(.+)$/.exec(code);
    if (optM) {
      const [, optKey, optValRaw] = optM;
      const optVal = optValRaw.trim();
      if (optKey === 'showLegend' && (optVal === 'true' || optVal === 'false')) {
        ir.options.showLegend = optVal === 'true';
      } else if (optKey === 'ticks' && /^\d+$/.test(optVal)) {
        ir.options.ticks = Number(optVal);
      } else if ((optKey === 'max' || optKey === 'min') && parseStrictNumber(optVal) !== null) {
        ir.options[optKey] = Number(optVal);
      } else if (optKey === 'graticule' && (optVal === 'circle' || optVal === 'polygon')) {
        ir.options.graticule = optVal;
      } else {
        err(`Invalid radar option value '${optKey} ${optVal}'`);
        continue;
      }
      ir.statements.push({
        kind: 'radarOption',
        indent: cur.indent,
        inlineComment: comment,
        data: { key: optKey, rawVal: optVal },
      });
      continue;
    }

    err(`Unrecognized radar statement '${code}'`);
  }

  return { ir, diagnostics };
}

/** Serialize `RadarIR` back to lossless, byte-idempotent Mermaid `radar` source. */
export function serializeRadar(ir: RadarIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'radar-beta');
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
    if (stmt.kind === 'radarAxis') {
      out.push(withComment(`${ind}axis ${String(stmt.data.raw)}`, stmt.inlineComment));
    } else if (stmt.kind === 'radarCurve') {
      const rawLines = stmt.data.rawLines as string[] | undefined;
      if (rawLines && rawLines.length > 0) out.push(...rawLines);
    } else if (stmt.kind === 'radarOption') {
      const key = String(stmt.data.key) as keyof RadarIR['options'];
      out.push(withComment(`${ind}${key} ${String(ir.options[key])}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
