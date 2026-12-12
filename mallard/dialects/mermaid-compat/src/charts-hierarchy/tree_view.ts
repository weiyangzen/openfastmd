import {
  buildBaseIr,
  buildCoreTreeIR,
  consumeLeadingNonHeader,
  makeError,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripMatchingQuotes,
  stripTrailingComment,
  tryConsumeSharedLine,
  withComment,
} from './shared.ts';
import type { PreprocessedCharts, RawTreeSource } from './shared.ts';
import type { ChartsHierarchyParseResult, TreeViewIR, TreeViewNodeIR } from './types.ts';

const TREE_HDR_RE = /^(treeView-beta|treeView|treeview)$/;
const TREE_NODE_RE = /^("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')$/;

function toRawTree(n: TreeViewNodeIR): RawTreeSource {
  return {
    idHint: n.name,
    label: n.name,
    attrs: { level: n.level },
    children: n.children.map(toRawTree),
  };
}

/** Parse Mermaid `treeView-beta` (and aliases `treeView`/`treeview`) bridged to `@mallard/core` `TreeIR`. */
export function parseTreeView(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<TreeViewIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: TreeViewIR = {
    ...buildBaseIr('treeView', 'treeView-beta', 'treeView-beta', pre.envelope, pre.trailingNewline, true),
    roots: [],
    tree: { type: 'tree', keyword: 'treeView-beta', mode: 'ordered', forest: true, root: [] },
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing treeView diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  const hm = TREE_HDR_RE.exec(hdrCode);
  if (!hm) {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid treeView header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hm[1];
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  const stack: Array<{ level: number; node: TreeViewNodeIR }> = [];
  let seq = 0;

  for (let i = headerIdx + 1; i < pre.lines.length; i++) {
    const nextIdx = tryConsumeSharedLine(pre.lines, i, pre.bodyLineOffset, ir, diagnostics, ir.statements, {
      allowTitle: false,
      allowAcc: true,
    });
    if (nextIdx !== -1) {
      i = nextIdx - 1;
      continue;
    }

    const cur = pre.lines[i];
    const { code, comment } = stripTrailingComment(cur.trimmed);
    const nm = TREE_NODE_RE.exec(code);
    if (!nm) {
      diagnostics.push(makeError(cur.line, cur.col, `treeView node must be a quoted string: '${code}'`, pre.bodyLineOffset));
      continue;
    }
    const { value: name, quote } = stripMatchingQuotes(nm[1]);
    const level = cur.indent.length;
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop();
    const node: TreeViewNodeIR = {
      id: `tv_${seq++}`,
      name,
      quote: quote ?? '"',
      level,
      children: [],
    };
    if (stack.length === 0) ir.roots.push(node);
    else stack[stack.length - 1].node.children.push(node);
    stack.push({ level, node });

    ir.statements.push({
      kind: 'treeViewNode',
      indent: cur.indent,
      inlineComment: comment,
      data: { node },
    });
  }

  const bridged = buildCoreTreeIR(ir.keyword, ir.roots.map(toRawTree));
  ir.tree = bridged.tree;
  ir.nodes = bridged.nodes;
  ir.edges = bridged.edges;
  return { ir, diagnostics };
}

/** Serialize `TreeViewIR` back to lossless, byte-idempotent Mermaid `treeView` source. */
export function serializeTreeView(ir: TreeViewIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'treeView-beta');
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
    if (stmt.kind === 'treeViewNode') {
      const n = stmt.data.node as TreeViewNodeIR;
      out.push(withComment(`${stmt.indent ?? ''}${n.quote}${n.name}${n.quote}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
