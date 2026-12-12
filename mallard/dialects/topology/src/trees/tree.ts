import { validate } from '@mallard/core';
import type { Diagnostic, SourceSpan, Token } from '@mallard/spec';
import {
  collectOrderedAttrKeys,
  collectLogicalLines,
  findClosingBracket,
  formatAttrPairs,
  formatLabel,
  makeError,
  parseAttributeBlock,
  parseLabelToken,
  parseStrictBooleanToken,
  preprocessTreeSource,
  rawSlice,
  readNodeIdentifier,
  serializeSharedHeaderProp,
  serializeWithTreeEnvelope,
  shiftSpan,
  takeCommentsUpTo,
  tryParseSharedHeaderProp,
  VALID_DIRECTIONS,
} from './shared.ts';
import type { LogicalLine, PreprocessedTreeSource } from './shared.ts';
import type {
  EdgeFormatMeta,
  NodeFormatMeta,
  TreeExtraEdge,
  TreeExtraEdgeKind,
  TreeIR,
  TreeMode,
  TreeNode,
  TreeParseResult,
  TreeSyntaxMeta,
  TreeWithMeta,
} from './types.ts';

export const TREE_KEYWORDS: readonly string[] = Object.freeze([
  'tree',
  'trie',
  'merkle',
  'dendrogram',
]);

const VALID_TREE_MODES = new Set<TreeMode>(['ordered', 'trie', 'merkle', 'dendrogram', 'spanning']);
const EXTRA_EDGE_KINDS = new Set<TreeExtraEdgeKind>(['back', 'cross', 'forward']);

function defaultModeForKeyword(kw: string): TreeMode | undefined {
  if (kw === 'trie' || kw === 'merkle' || kw === 'dendrogram') return kw;
  return undefined;
}

function isExtraEdgeLine(toks: readonly Token[], body: string): boolean {
  if (toks.length === 0) return false;
  const head = toks[0].text as TreeExtraEdgeKind;
  if (!EXTRA_EDGE_KINDS.has(head)) return false;
  if (toks.some((t) => t.kind === 'arrow')) return true;
  const second = toks[1];
  if (!second) return false;
  if (second.kind === 'string' || second.kind === 'markdownString') return false;
  if (second.kind === 'punct' && second.text === '[') return false;
  const id = readNodeIdentifier(toks, 1, body);
  return id !== null && toks[id.nextIdx]?.kind === 'arrow';
}

function parseExtraEdgeLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): { edge: TreeExtraEdge; meta: EdgeFormatMeta } | null {
  const toks = line.tokens;
  const kind = toks[0].text as TreeExtraEdgeKind;
  const firstTok = toks[0];
  const lastTok = toks[toks.length - 1];
  const span: SourceSpan = shiftSpan({ start: firstTok.span.start, end: lastTok.span.end }, bodyLineOffset);

  const fromId = readNodeIdentifier(toks, 1, body);
  if (!fromId) {
    diagnostics.push(
      makeError(firstTok.span.start.line, firstTok.span.start.column, `Expected source node id in '${kind}' edge`, bodyLineOffset),
    );
    return null;
  }
  const arrowTok = toks[fromId.nextIdx];
  if (!arrowTok || arrowTok.kind !== 'arrow' || (arrowTok.text !== '->' && arrowTok.text !== '-->')) {
    const errTok = arrowTok ?? toks[fromId.nextIdx - 1];
    diagnostics.push(
      makeError(errTok.span.start.line, errTok.span.start.column, `Expected '->' in '${kind}' extra edge`, bodyLineOffset),
    );
    return null;
  }
  const toId = readNodeIdentifier(toks, fromId.nextIdx + 1, body);
  if (!toId) {
    diagnostics.push(
      makeError(arrowTok.span.start.line, arrowTok.span.start.column, `Expected target node id after '->' in '${kind}' edge`, bodyLineOffset),
    );
    return null;
  }

  let pos = toId.nextIdx;
  let label: string | undefined;
  let labelMarkdown = false;
  if (pos < toks.length) {
    const lbl = parseLabelToken(toks[pos]);
    if (lbl) {
      label = lbl.label;
      labelMarkdown = lbl.markdown;
      pos++;
    }
  }
  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingBracket(toks, pos);
    if (closeIdx !== -1) {
      parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, diagnostics);
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }
  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in '${kind}' edge`, bodyLineOffset),
    );
  }

  const edge: TreeExtraEdge = {
    kind,
    from: fromId.id,
    to: toId.id,
    ...(label !== undefined ? { label } : {}),
    span,
  };
  return {
    edge,
    meta: {
      ...(labelMarkdown ? { labelMarkdown: true } : {}),
      ...(line.inlineComment ? { inlineComment: line.inlineComment } : {}),
    },
  };
}

function parseTreeNodeLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): { node: TreeNode; meta: NodeFormatMeta } | null {
  const toks = line.tokens;
  const idRes = readNodeIdentifier(toks, 0, body);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Expected tree node identifier, got '${toks[0].text}'`, bodyLineOffset),
    );
    return null;
  }

  const lastTok = toks[toks.length - 1];
  const span: SourceSpan = shiftSpan({ start: toks[0].span.start, end: lastTok.span.end }, bodyLineOffset);
  let pos = idRes.nextIdx;
  let label: string | undefined;
  let labelMarkdown = false;
  if (pos < toks.length) {
    const lbl = parseLabelToken(toks[pos]);
    if (lbl) {
      label = lbl.label;
      labelMarkdown = lbl.markdown;
      pos++;
    }
  }

  let attrs: Record<string, unknown> | undefined;
  const nodeMeta: NodeFormatMeta = {
    id: idRes.id,
    ...(labelMarkdown ? { labelMarkdown: true } : {}),
    ...(line.inlineComment ? { inlineComment: line.inlineComment } : {}),
  };

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingBracket(toks, pos);
    if (closeIdx !== -1) {
      const entries = parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, diagnostics);
      attrs = {};
      nodeMeta.attrOrder = [];
      for (const e of entries) {
        attrs[e.key] = e.value;
        nodeMeta.attrOrder.push(e.key);
        if (e.rawNum !== undefined) {
          nodeMeta.rawNumbers ??= {};
          nodeMeta.rawNumbers[e.key] = e.rawNum;
        }
        if (e.quoted) {
          nodeMeta.quotedAttrs ??= {};
          nodeMeta.quotedAttrs[e.key] = true;
        }
      }
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in tree node '${idRes.id}'`, bodyLineOffset),
    );
  }

  const node: TreeNode = {
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    ...(attrs && Object.keys(attrs).length > 0 ? { attrs } : {}),
    span,
  };
  return { node, meta: nodeMeta };
}

/** Parse a `tree` (or `trie`/`merkle`/`dendrogram`) diagram into a validated `TreeIR`. */
export function parseTree(source: string, pre?: PreprocessedTreeSource): TreeParseResult<TreeWithMeta> {
  const p = pre ?? preprocessTreeSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, eol, tokens, trailingNewline } = p;
  const { lines, lineStarts } = collectLogicalLines(tokens, comments, body);
  const consumedInlineLines = new Set<number>();
  for (const l of lines) {
    if (l.inlineComment) consumedInlineLines.add(l.endLine);
  }
  const commentCursor = { index: 0 };

  const meta: TreeSyntaxMeta = { eol, trailingNewline, headerOrder: [] };
  if (lines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty tree diagram', bodyLineOffset));
    return { ir: { type: 'tree', keyword: 'tree', root: [], envelope, meta }, diagnostics };
  }

  const hdr = lines[0];
  meta.leadingComments = takeCommentsUpTo(comments, commentCursor, hdr.startLine - 1, consumedInlineLines, body, lineStarts);
  if (hdr.inlineComment) meta.headerInlineComment = hdr.inlineComment;

  const keyword = hdr.tokens[0].text;
  if (!TREE_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected 'tree' keyword, got '${keyword}'`, bodyLineOffset),
    );
  }
  if (hdr.tokens.length >= 2) {
    const dirTok = hdr.tokens[1];
    if (VALID_DIRECTIONS.has(dirTok.text)) meta.direction = dirTok.text;
    else diagnostics.push(makeError(dirTok.span.start.line, dirTok.span.start.column, `Invalid tree direction '${dirTok.text}'`, bodyLineOffset));
  }
  if (hdr.tokens.length > 2) {
    diagnostics.push(
      makeError(hdr.tokens[2].span.start.line, hdr.tokens[2].span.start.column, `Unexpected token '${hdr.tokens[2].text}' in tree header`, bodyLineOffset),
    );
  }

  let explicitMode: TreeMode | undefined;
  let forest: boolean | undefined;
  const roots: TreeNode[] = [];
  const extraEdges: TreeExtraEdge[] = [];
  const stack: Array<{ indent: number; node: TreeNode }> = [];
  const nodeMeta: NodeFormatMeta[] = [];
  const edgeMeta: EdgeFormatMeta[] = [];
  let nodesStarted = false;

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const pendingComments = takeCommentsUpTo(comments, commentCursor, line.startLine - 1, consumedInlineLines, body, lineStarts);
    const toks = line.tokens;
    const head = toks[0].text;

    if (tryParseSharedHeaderProp(line, body, bodyLineOffset, meta, diagnostics)) {
      if (pendingComments.length > 0) {
        meta.headerComments ??= {};
        const key = meta.headerOrder![meta.headerOrder!.length - 1];
        meta.headerComments[key] = pendingComments;
      }
      continue;
    }

    if (!nodesStarted && head === 'mode' && toks[1]?.text === ':') {
      const modeVal = toks[2]?.text as TreeMode | undefined;
      if (!modeVal || toks.length !== 3 || !VALID_TREE_MODES.has(modeVal)) {
        const errTok = toks[2] ?? toks[1];
        diagnostics.push(
          makeError(errTok.span.start.line, errTok.span.start.column, `Invalid tree mode '${rawSlice(body, toks[2] ?? toks[1], toks[toks.length - 1])}'`, bodyLineOffset),
        );
      } else {
        explicitMode = modeVal;
      }
      meta.headerOrder!.push('mode');
      if (pendingComments.length > 0) {
        meta.headerComments ??= {};
        meta.headerComments.mode = pendingComments;
      }
      if (line.inlineComment) {
        meta.headerInlineComments ??= {};
        meta.headerInlineComments.mode = line.inlineComment;
      }
      continue;
    }

    if (!nodesStarted && head === 'forest' && toks[1]?.text === ':') {
      const boolVal = toks.length === 3 ? parseStrictBooleanToken(toks[2]) : null;
      if (boolVal === null) {
        const errTok = toks[2] ?? toks[1];
        diagnostics.push(makeError(errTok.span.start.line, errTok.span.start.column, 'forest must be true or false', bodyLineOffset));
      } else {
        forest = boolVal;
      }
      meta.headerOrder!.push('forest');
      if (pendingComments.length > 0) {
        meta.headerComments ??= {};
        meta.headerComments.forest = pendingComments;
      }
      if (line.inlineComment) {
        meta.headerInlineComments ??= {};
        meta.headerInlineComments.forest = line.inlineComment;
      }
      continue;
    }

    if (isExtraEdgeLine(toks, body)) {
      nodesStarted = true;
      const parsed = parseExtraEdgeLine(line, body, bodyLineOffset, diagnostics);
      if (parsed) {
        if (pendingComments.length > 0) parsed.meta.leadingComments = pendingComments;
        extraEdges.push(parsed.edge);
        edgeMeta.push(parsed.meta);
      }
      continue;
    }

    nodesStarted = true;
    const parsedNode = parseTreeNodeLine(line, body, bodyLineOffset, diagnostics);
    if (!parsedNode) continue;
    if (pendingComments.length > 0) parsedNode.meta.leadingComments = pendingComments;
    nodeMeta.push(parsedNode.meta);

    while (stack.length > 0 && stack[stack.length - 1].indent >= line.indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(parsedNode.node);
    } else {
      stack[stack.length - 1].node.children ??= [];
      stack[stack.length - 1].node.children.push(parsedNode.node);
    }
    stack.push({ indent: line.indent, node: parsedNode.node });
  }

  meta.eofComments = takeCommentsUpTo(comments, commentCursor, Number.MAX_SAFE_INTEGER, consumedInlineLines, body, lineStarts);
  if (nodeMeta.length > 0) meta.nodeMeta = nodeMeta;
  if (edgeMeta.length > 0) meta.edgeMeta = edgeMeta;

  if (roots.length === 0) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, 'tree diagram must declare at least one node', bodyLineOffset),
    );
  }

  const inferredMode = explicitMode ?? defaultModeForKeyword(keyword) ?? (extraEdges.length > 0 ? 'spanning' : 'ordered');
  meta.inferredMode = inferredMode;
  const irSpan = shiftSpan({ start: hdr.tokens[0].span.start, end: lines[lines.length - 1].tokens.at(-1)!.span.end }, bodyLineOffset);

  const ir: TreeWithMeta = {
    type: 'tree',
    keyword,
    mode: inferredMode,
    ...(forest !== undefined ? { forest } : {}),
    root: roots.length === 1 ? roots[0] : roots,
    ...(extraEdges.length > 0 ? { extraEdges } : {}),
    span: irSpan,
    envelope,
    meta,
  };

  diagnostics.push(...validate(ir));
  return { ir, diagnostics };
}

/** Serialize a `TreeIR` (parsed or builder-constructed) to lossless, byte-idempotent Mallard text. */
export function serializeTree(ir: TreeWithMeta): string {
  const meta = ir.meta;
  const kw = ir.keyword || 'tree';
  const dir = meta ? meta.direction : 'TD';
  const bodyLines: string[] = [];
  if (meta?.leadingComments?.length) bodyLines.push(...meta.leadingComments);

  const headerTail = meta?.headerInlineComment ? ` ${meta.headerInlineComment}` : '';
  bodyLines.push(`${kw}${dir ? ` ${dir}` : ''}${headerTail}`);

  if (meta?.headerOrder) {
    for (const prop of meta.headerOrder) {
      if (meta.headerComments?.[prop]?.length) bodyLines.push(...meta.headerComments[prop]);
      const inline = meta.headerInlineComments?.[prop] ? ` ${meta.headerInlineComments[prop]}` : '';
      if (prop === 'mode' && ir.mode !== undefined) {
        bodyLines.push(`  mode: ${ir.mode}${inline}`);
      } else if (prop === 'forest' && ir.forest !== undefined) {
        bodyLines.push(`  forest: ${String(ir.forest)}${inline}`);
      } else {
        const shared = serializeSharedHeaderProp(prop, meta);
        if (shared !== null) bodyLines.push(...shared.split('\n'));
      }
    }
    if (!meta.headerOrder.includes('mode') && ir.mode !== undefined && ir.mode !== meta.inferredMode) {
      bodyLines.push(`  mode: ${ir.mode}`);
    }
    if (!meta.headerOrder.includes('forest') && ir.forest !== undefined) {
      bodyLines.push(`  forest: ${String(ir.forest)}`);
    }
  } else {
    if (ir.mode !== undefined) bodyLines.push(`  mode: ${ir.mode}`);
    if (ir.forest !== undefined) bodyLines.push(`  forest: ${String(ir.forest)}`);
  }

  const roots = Array.isArray(ir.root) ? ir.root : [ir.root];
  let nodeIdx = 0;
  const emptySkip = new Set<string>();

  const emitNode = (node: TreeNode, depth: number): void => {
    const rawNm = meta?.nodeMeta?.[nodeIdx++];
    const nm = rawNm && (rawNm.id === undefined || rawNm.id === node.id) ? rawNm : undefined;
    if (nm?.leadingComments?.length) bodyLines.push(...nm.leadingComments);
    const indent = '  '.repeat(depth + 1);
    const labelPart = node.label !== undefined ? ` ${formatLabel(node.label, nm?.labelMarkdown)}` : '';
    const keys = collectOrderedAttrKeys(node.attrs, nm, emptySkip, []);
    const pairs = keys.map((k) => ({
      key: k,
      value: node.attrs![k],
      rawNum: nm?.rawNumbers?.[k],
      quoted: nm?.quotedAttrs?.[k],
    }));
    const attrPart = formatAttrPairs(pairs);
    const tail = nm?.inlineComment ? ` ${nm.inlineComment}` : '';
    bodyLines.push(`${indent}${node.id}${labelPart}${attrPart}${tail}`);
    for (const child of node.children ?? []) {
      emitNode(child, depth + 1);
    }
  };

  for (const r of roots) {
    if (r) emitNode(r, 0);
  }

  const edges = ir.extraEdges ?? [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const em = meta?.edgeMeta?.[i];
    if (em?.leadingComments?.length) bodyLines.push(...em.leadingComments);
    const labelPart = e.label !== undefined ? ` ${formatLabel(e.label, em?.labelMarkdown)}` : '';
    const tail = em?.inlineComment ? ` ${em.inlineComment}` : '';
    bodyLines.push(`  ${e.kind} ${e.from} -> ${e.to}${labelPart}${tail}`);
  }

  if (meta?.eofComments?.length) bodyLines.push(...meta.eofComments);
  return serializeWithTreeEnvelope(ir.envelope, kw, bodyLines, meta);
}
