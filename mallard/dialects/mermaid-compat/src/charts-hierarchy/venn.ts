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
import type { ChartsHierarchyParseResult, VennIR, VennSubsetIR, VennTextIR } from './types.ts';

const SET_RE = /^set\s+([A-Za-z0-9_-]+)(?:\[\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]*)\s*\])?(?:\s*:\s*([^\s]+))?$/;
const UNION_RE = /^union\s+([A-Za-z0-9_,-]+)(?:\[\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]*)\s*\])?(?:\s*:\s*([^\s]+))?$/;
const TEXT_QUOTED_RE = /^text\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/;
const TEXT_ID_RE = /^text\s+([A-Za-z0-9_-]+)(?:\[\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|[^\]]*)\s*\])?$/;

/** Parse Mermaid `venn-beta` (and forward alias `venn`) into `VennIR`. */
export function parseVenn(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<VennIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: VennIR = {
    ...buildBaseIr('venn', 'venn-beta', 'venn-beta', pre.envelope, pre.trailingNewline, false),
    subsets: [],
    texts: [],
    styles: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing venn diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  if (hdrCode !== 'venn-beta' && hdrCode !== 'venn') {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid venn header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hdrCode;
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  const declaredSets = new Set<string>();
  let currentSets: string[] = [];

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

    if (/^set(?:\s|$)/.test(code)) {
      const sm = SET_RE.exec(code);
      if (!sm) {
        err(`Invalid venn set statement '${code}'`);
        continue;
      }
      const id = sm[1];
      let size: number | undefined;
      if (sm[3] !== undefined) {
        const parsed = parseStrictNumber(sm[3]);
        if (parsed === null) {
          err(`Invalid set size '${sm[3]}'`);
          continue;
        }
        size = parsed;
      }
      declaredSets.add(id);
      currentSets = [id];
      const label = sm[2] !== undefined ? stripMatchingQuotes(sm[2]).value : undefined;
      const subset: VennSubsetIR = {
        kind: 'set',
        sets: [id],
        ...(label !== undefined ? { label } : {}),
        ...(size !== undefined ? { size, rawSize: sm[3] } : {}),
        hasBracketLabel: sm[2] !== undefined,
      };
      const sIdx = ir.subsets.push(subset) - 1;
      ir.nodes.push({ id, label: label ?? id, attrs: { ...(size !== undefined ? { size } : {}) } });
      ir.statements.push({
        kind: 'vennSet',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: sIdx, rawTail: code.slice(3).trim() },
      });
      continue;
    }

    if (/^union(?:\s|$)/.test(code)) {
      const um = UNION_RE.exec(code);
      if (!um) {
        err(`Invalid venn union statement '${code}'`);
        continue;
      }
      const ids = um[1].split(',').map((s) => s.trim()).filter(Boolean);
      if (ids.length < 2) {
        err('union requires multiple identifiers');
        continue;
      }
      const missing = ids.find((id) => !declaredSets.has(id));
      if (missing) {
        err(`union references undeclared set '${missing}'`);
        continue;
      }
      let size: number | undefined;
      if (um[3] !== undefined) {
        const parsed = parseStrictNumber(um[3]);
        if (parsed === null) {
          err(`Invalid union size '${um[3]}'`);
          continue;
        }
        size = parsed;
      }
      currentSets = ids;
      const label = um[2] !== undefined ? stripMatchingQuotes(um[2]).value : undefined;
      const subset: VennSubsetIR = {
        kind: 'union',
        sets: ids,
        ...(label !== undefined ? { label } : {}),
        ...(size !== undefined ? { size, rawSize: um[3] } : {}),
        hasBracketLabel: um[2] !== undefined,
      };
      const uIdx = ir.subsets.push(subset) - 1;
      ir.statements.push({
        kind: 'vennUnion',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: uIdx, rawTail: code.slice(5).trim() },
      });
      continue;
    }

    if (/^text(?:\s|$)/.test(code)) {
      if (currentSets.length === 0) {
        err('venn text node must appear under a set or union');
        continue;
      }
      const tqm = TEXT_QUOTED_RE.exec(code);
      const tim = tqm ? null : TEXT_ID_RE.exec(code);
      if (!tqm && !tim) {
        err(`Invalid venn text node '${code}'`);
        continue;
      }
      const id = tqm ? stripMatchingQuotes(tqm[1]).value : tim![1];
      const label = tqm
        ? id
        : tim![2] !== undefined
          ? stripMatchingQuotes(tim![2]).value
          : id;
      const textItem: VennTextIR = { id, label, sets: [...currentSets], rawTail: code.slice(4).trim() };
      const tIdx = ir.texts.push(textItem) - 1;
      ir.statements.push({
        kind: 'vennText',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: tIdx },
      });
      continue;
    }

    const stM = /^style\s+([A-Za-z0-9_,-]+)\s+(.+)$/.exec(code);
    if (stM) {
      const targets = splitCommaArgs(stM[1]).filter(Boolean);
      const stIdx = ir.styles.push({ targets, rawTargets: stM[1], rawStyles: stM[2] }) - 1;
      ir.statements.push({
        kind: 'vennStyle',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: stIdx },
      });
      continue;
    }

    err(`Unrecognized venn statement '${code}'`);
  }

  return { ir, diagnostics };
}

/** Serialize `VennIR` back to lossless, byte-idempotent Mermaid `venn` source. */
export function serializeVenn(ir: VennIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'venn-beta');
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
    if (stmt.kind === 'vennSet') {
      out.push(withComment(`${ind}set ${String(stmt.data.rawTail)}`, stmt.inlineComment));
    } else if (stmt.kind === 'vennUnion') {
      out.push(withComment(`${ind}union ${String(stmt.data.rawTail)}`, stmt.inlineComment));
    } else if (stmt.kind === 'vennText') {
      const t = ir.texts[Number(stmt.data.index)];
      if (t) out.push(withComment(`${ind}text ${t.rawTail}`, stmt.inlineComment));
    } else if (stmt.kind === 'vennStyle') {
      const st = ir.styles[Number(stmt.data.index)];
      if (st) out.push(withComment(`${ind}style ${st.rawTargets} ${st.rawStyles}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
