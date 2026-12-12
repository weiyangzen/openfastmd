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
import type { ChartsHierarchyParseResult, MindmapIR, MindmapNodeIR, MindmapShape } from './types.ts';

const SHAPE_PAIRS: ReadonlyArray<{ open: string; close: string; shape: MindmapShape }> = [
  { open: '{{', close: '}}', shape: 'hexagon' },
  { open: '((', close: '))', shape: 'circle' },
  { open: '))', close: '((', shape: 'bang' },
  { open: '[', close: ']', shape: 'square' },
  { open: '(', close: ')', shape: 'rounded' },
  { open: ')', close: '(', shape: 'cloud' },
];

function unwrapLabel(raw: string): string {
  const t = raw.trim();
  if (t.startsWith('"`') && t.endsWith('`"') && t.length >= 4) return t.slice(2, -2);
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) return t.slice(1, -1);
  return t;
}

function parseMindmapHead(raw: string): { nodeId: string; label: string; shape: MindmapShape } {
  const s = raw.trim();
  for (const { open, close, shape } of SHAPE_PAIRS) {
    if (!s.endsWith(close)) continue;
    const openIdx = s.indexOf(open);
    if (openIdx === -1 || openIdx + open.length > s.length - close.length) continue;
    const rawId = s.slice(0, openIdx).trim();
    const inner = s.slice(openIdx + open.length, s.length - close.length);
    const label = unwrapLabel(inner);
    return { nodeId: rawId || label, label, shape };
  }
  const label = unwrapLabel(s);
  return { nodeId: label, label, shape: 'default' };
}

function toRawTree(n: MindmapNodeIR): RawTreeSource {
  return {
    idHint: n.nodeId,
    label: n.label,
    attrs: {
      shape: n.shape,
      ...(n.icon ? { icon: n.icon } : {}),
      ...(n.cssClasses ? { cssClasses: n.cssClasses } : {}),
    },
    children: n.children.map(toRawTree),
  };
}

/** Parse Mermaid `mindmap` diagram (7 shapes, icons, classes, single root) into `MindmapIR`. */
export function parseMindmap(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<MindmapIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: MindmapIR = {
    ...buildBaseIr('mindmap', 'mindmap', 'mindmap', pre.envelope, pre.trailingNewline, true),
    tree: { type: 'tree', keyword: 'mindmap', mode: 'ordered', forest: true, root: [] },
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing mindmap header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  if (hdrCode !== 'mindmap') {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid mindmap header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  const stack: Array<{ indent: number; node: MindmapNodeIR }> = [];
  let rootIndent: number | null = null;
  let lastNode: MindmapNodeIR | null = null;
  let seq = 0;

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
    const iconOnly = /^::icon\(([^)]*)\)$/.exec(code);
    if (iconOnly) {
      if (!lastNode) {
        diagnostics.push(makeError(cur.line, cur.col, '::icon(...) requires a preceding mindmap node', pre.bodyLineOffset));
      } else {
        lastNode.icon = iconOnly[1].trim();
      }
      ir.statements.push({ kind: 'mindmapModifier', indent: cur.indent, inlineComment: comment, data: { raw: cur.raw } });
      continue;
    }

    const clsOnly = /^:::\s*(.+)$/.exec(code);
    if (clsOnly) {
      if (!lastNode) {
        diagnostics.push(makeError(cur.line, cur.col, ':::class requires a preceding mindmap node', pre.bodyLineOffset));
      } else {
        lastNode.cssClasses = clsOnly[1].trim();
      }
      ir.statements.push({ kind: 'mindmapModifier', indent: cur.indent, inlineComment: comment, data: { raw: cur.raw } });
      continue;
    }

    let head = code;
    let inlineClasses: string | undefined;
    let inlineIcon: string | undefined;
    const inlineClsM = /\s*:::\s*(.+)$/.exec(head);
    if (inlineClsM) {
      inlineClasses = inlineClsM[1].trim();
      head = head.slice(0, inlineClsM.index).trim();
    }
    const inlineIconM = /\s*::icon\(([^)]*)\)$/.exec(head);
    if (inlineIconM) {
      inlineIcon = inlineIconM[1].trim();
      head = head.slice(0, inlineIconM.index).trim();
    }

    const parsed = parseMindmapHead(head);
    const indent = cur.indent.length;
    if (rootIndent === null) {
      rootIndent = indent;
    } else if (indent <= rootIndent) {
      diagnostics.push(makeError(cur.line, cur.col, 'Multiple roots are not allowed in mindmap', pre.bodyLineOffset));
      continue;
    }

    while (stack.length > 0 && stack[stack.length - 1].indent >= indent) stack.pop();
    const node: MindmapNodeIR = {
      id: `mm_${seq++}`,
      nodeId: parsed.nodeId,
      label: parsed.label,
      shape: parsed.shape,
      indent,
      ...(inlineIcon ? { icon: inlineIcon } : {}),
      ...(inlineClasses ? { cssClasses: inlineClasses } : {}),
      rawHead: code,
      children: [],
    };
    if (!ir.root) ir.root = node;
    else if (stack.length > 0) stack[stack.length - 1].node.children.push(node);
    stack.push({ indent, node });
    lastNode = node;
    ir.statements.push({ kind: 'mindmapNode', indent: cur.indent, inlineComment: comment, data: { raw: cur.raw } });
  }

  if (!ir.root) {
    diagnostics.push(makeError(hdr.line, hdr.col, 'Mindmap diagram requires a root node', pre.bodyLineOffset));
  } else {
    const bridged = buildCoreTreeIR(ir.keyword, [toRawTree(ir.root)]);
    ir.tree = bridged.tree;
    ir.nodes = bridged.nodes;
    ir.edges = bridged.edges;
  }

  return { ir, diagnostics };
}

/** Serialize `MindmapIR` back to lossless, byte-idempotent Mermaid `mindmap` source. */
export function serializeMindmap(ir: MindmapIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || 'mindmap');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    if (stmt.kind === 'mindmapNode' || stmt.kind === 'mindmapModifier') {
      out.push(String(stmt.data.raw ?? ''));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
