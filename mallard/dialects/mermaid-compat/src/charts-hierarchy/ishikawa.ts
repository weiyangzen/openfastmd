import {
  buildBaseIr,
  buildCoreTreeIR,
  consumeLeadingNonHeader,
  makeError,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
} from './shared.ts';
import type { PreprocessedCharts, RawTreeSource } from './shared.ts';
import type { ChartsHierarchyParseResult, IshikawaIR, IshikawaNodeIR } from './types.ts';

const ISH_HDR_RE = /^(ishikawa(?:-beta)?|fishbone(?:-beta)?)(?:\s+(.*))?$/i;

function toRawTree(n: IshikawaNodeIR): RawTreeSource {
  return {
    idHint: n.text,
    label: n.text,
    children: n.children.map(toRawTree),
  };
}

/** Parse Mermaid `ishikawa` / `ishikawa-beta` (and `fishbone` alias) into `IshikawaIR` + `TreeIR`. */
export function parseIshikawa(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<IshikawaIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: IshikawaIR = {
    ...buildBaseIr('ishikawa', 'ishikawa-beta', 'ishikawa-beta', pre.envelope, pre.trailingNewline, true),
    tree: { type: 'tree', keyword: 'ishikawa-beta', mode: 'ordered', forest: true, root: [] },
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing ishikawa diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  const hm = ISH_HDR_RE.exec(hdrCode);
  if (!hm) {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid ishikawa header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hm[1];
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  const stack: Array<{ indent: number; node: IshikawaNodeIR }> = [];
  let seq = 0;

  if (hm[2] && hm[2].trim()) {
    const text = hm[2].trim();
    ir.inlineRootText = text;
    ir.title = text;
    const root: IshikawaNodeIR = { id: `ish_${seq++}`, text, indent: -1, children: [] };
    ir.root = root;
    stack.push({ indent: -1, node: root });
  }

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
    const indent = cur.indent.length;
    const node: IshikawaNodeIR = { id: `ish_${seq++}`, text: code, indent, children: [] };

    if (!ir.root) {
      ir.root = node;
      ir.title = code;
      // Anchor root at effective indent -1 so same-indent top-level categories attach as its children.
      stack.push({ indent: -1, node });
    } else {
      while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
      stack[stack.length - 1].node.children.push(node);
      stack.push({ indent, node });
    }

    ir.statements.push({
      kind: 'ishikawaNode',
      indent: cur.indent,
      inlineComment: comment,
      data: { node },
    });
  }

  if (!ir.root) {
    diagnostics.push(makeError(hdr.line, hdr.col, 'Ishikawa diagram requires a root problem node', pre.bodyLineOffset));
  } else {
    const bridged = buildCoreTreeIR(ir.keyword, [toRawTree(ir.root)]);
    ir.tree = bridged.tree;
    ir.nodes = bridged.nodes;
    ir.edges = bridged.edges;
  }

  return { ir, diagnostics };
}

/** Serialize `IshikawaIR` back to lossless, byte-idempotent Mermaid `ishikawa` source. */
export function serializeIshikawa(ir: IshikawaIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'ishikawa-beta');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    if (stmt.kind === 'ishikawaNode') {
      const n = stmt.data.node as IshikawaNodeIR;
      const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
      out.push(`${stmt.indent ?? '  '}${n.text}${tail}`);
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
