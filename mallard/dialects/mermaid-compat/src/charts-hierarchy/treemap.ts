import {
  buildBaseIr,
  buildCoreTreeIR,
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
import type { PreprocessedCharts, RawTreeSource } from './shared.ts';
import type { ChartsHierarchyParseResult, TreemapIR, TreemapNodeIR } from './types.ts';

const TREEMAP_NODE_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')(?:\s*:\s*(?!::)([^\s:]+))?(?:\s*:::\s*([^\s]+))?$/;

function toRawTree(n: TreemapNodeIR): RawTreeSource {
  return {
    idHint: n.name,
    label: n.name,
    attrs: {
      ...(n.value !== undefined ? { value: n.value } : {}),
      ...(n.classSelector ? { classSelector: n.classSelector } : {}),
    },
    children: n.children.map(toRawTree),
  };
}

/** Parse Mermaid `treemap` / `treemap-beta` diagram into `TreemapIR` (with `TreeIR` bridge). */
export function parseTreemap(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<TreemapIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: TreemapIR = {
    ...buildBaseIr('treemap', 'treemap-beta', 'treemap-beta', pre.envelope, pre.trailingNewline, true),
    roots: [],
    classDefs: [],
    tree: { type: 'tree', keyword: 'treemap-beta', mode: 'ordered', forest: true, root: [] },
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing treemap header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  if (hdrCode !== 'treemap' && hdrCode !== 'treemap-beta') {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid treemap header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hdrCode;
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  const stack: Array<{ indent: number; node: TreemapNodeIR }> = [];
  let seq = 0;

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

    if (/^class\s+/.test(code)) {
      err('treemap does not support `class` statement; use inline :::className');
      continue;
    }

    const clsM = /^classDef\s+([^\s]+)\s+(.+?)(;?)$/.exec(code);
    if (clsM) {
      const cIdx = ir.classDefs.push({ id: clsM[1], styles: clsM[2].trim(), trailingSemi: clsM[3] === ';' }) - 1;
      ir.statements.push({
        kind: 'treemapClassDef',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: cIdx },
      });
      continue;
    }

    const nm = TREEMAP_NODE_RE.exec(code);
    if (!nm) {
      err(`Invalid treemap node line '${code}' (node labels must be quoted)`);
      continue;
    }
    const { value: name, quote } = stripMatchingQuotes(nm[1]);
    let val: number | undefined;
    if (nm[2] !== undefined) {
      const parsedVal = parseStrictNumber(nm[2]);
      if (parsedVal === null) {
        err(`Invalid numeric weight '${nm[2]}' in treemap node '${name}'`);
        continue;
      }
      val = parsedVal;
    }

    const indent = cur.indent.length;
    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
    const node: TreemapNodeIR = {
      id: `tm_${++seq}`,
      name,
      quote: quote ?? '"',
      ...(val !== undefined ? { value: val, rawValue: nm[2] } : {}),
      ...(nm[3] ? { classSelector: nm[3] } : {}),
      indent,
      children: [],
    };
    if (stack.length === 0) ir.roots.push(node);
    else stack[stack.length - 1].node.children.push(node);
    stack.push({ indent, node });

    ir.statements.push({
      kind: 'treemapNode',
      indent: cur.indent,
      inlineComment: comment,
      data: { node, rawColonSep: nm[0].includes(': ') ? ': ' : ':', hasClassSpace: nm[0].includes(' :::') },
    });
  }

  const bridged = buildCoreTreeIR(ir.keyword, ir.roots.map(toRawTree));
  ir.tree = bridged.tree;
  ir.nodes = bridged.nodes;
  ir.edges = bridged.edges;
  return { ir, diagnostics };
}

/** Serialize `TreemapIR` back to lossless, byte-idempotent Mermaid `treemap` source. */
export function serializeTreemap(ir: TreemapIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'treemap-beta');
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
    const ind = stmt.indent ?? '';
    if (stmt.kind === 'treemapClassDef') {
      const c = ir.classDefs[Number(stmt.data.index)];
      if (c) out.push(withComment(`${ind}classDef ${c.id} ${c.styles}${c.trailingSemi ? ';' : ''}`, stmt.inlineComment));
    } else if (stmt.kind === 'treemapNode') {
      const n = stmt.data.node as TreemapNodeIR;
      const valStr = n.value !== undefined
        ? `${String(stmt.data.rawColonSep ?? ': ')}${n.rawValue && Number(n.rawValue) === n.value ? n.rawValue : String(n.value)}`
        : '';
      const clsStr = n.classSelector ? `${stmt.data.hasClassSpace ? ' ' : ''}:::${n.classSelector}` : '';
      out.push(withComment(`${ind}${n.quote}${n.name}${n.quote}${valStr}${clsStr}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
