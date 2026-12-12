import { validate } from '@mallard/core';
import type { Diagnostic, SourceSpan } from '@mallard/spec';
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
  NodeFormatMeta,
  SearchNode,
  SearchTreeMode,
  SearchTreeWithMeta,
  TreeParseResult,
  TreeSyntaxMeta,
} from './types.ts';

export const SEARCH_TREE_KEYWORDS: readonly string[] = Object.freeze([
  'searchTree',
  'mcts',
  'tot',
  'beam',
  'proofTree',
]);

const VALID_SEARCH_MODES = new Set<SearchTreeMode>(['mcts', 'tot', 'beam', 'proof']);
const SEARCH_PROMOTED_KEYS = new Set(['N', 'visits', 'V', 'value', 'Q', 'P', 'prior', 'ucb', 'UCB', 'status', 'pv', 'rule']);
const SEARCH_DEFAULT_ORDER = ['N', 'V', 'P', 'ucb', 'rule', 'status', 'pv'];

function defaultModeForSearchKeyword(kw: string): SearchTreeMode {
  if (kw === 'proofTree') return 'proof';
  if (kw === 'tot') return 'tot';
  if (kw === 'beam') return 'beam';
  return 'mcts';
}

function assignNumericField(
  field: 'N' | 'V' | 'P' | 'ucb',
  raw: unknown,
  span: SourceSpan,
  diagnostics: Diagnostic[],
): number | undefined {
  if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
  diagnostics.push(
    makeError(span.start.line, span.start.column, `searchTree attribute '${field}' must be a number, got '${String(raw)}'`),
  );
  return undefined;
}

function parseSearchNodeLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): { node: SearchNode; meta: NodeFormatMeta } | null {
  const toks = line.tokens;
  const idRes = readNodeIdentifier(toks, 0, body);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Expected searchTree node id, got '${toks[0].text}'`, bodyLineOffset),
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

  const node: SearchNode = {
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    span,
  };
  const nodeMeta: NodeFormatMeta = {
    id: idRes.id,
    ...(labelMarkdown ? { labelMarkdown: true } : {}),
    ...(line.inlineComment ? { inlineComment: line.inlineComment } : {}),
  };

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingBracket(toks, pos);
    if (closeIdx !== -1) {
      const entries = parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, diagnostics);
      nodeMeta.attrOrder = [];
      for (const e of entries) {
        const canonicalKey =
          e.key === 'visits' ? 'N'
            : e.key === 'value' || e.key === 'Q' ? 'V'
              : e.key === 'prior' ? 'P'
                : e.key === 'UCB' ? 'ucb'
                  : e.key;
        nodeMeta.attrOrder.push(canonicalKey);
        if (e.key === 'UCB') nodeMeta.ucbKey = 'UCB';
        if (e.rawNum !== undefined) {
          nodeMeta.rawNumbers ??= {};
          nodeMeta.rawNumbers[canonicalKey] = e.rawNum;
        }
        if (e.quoted) {
          nodeMeta.quotedAttrs ??= {};
          nodeMeta.quotedAttrs[canonicalKey] = true;
        }

        if (canonicalKey === 'N' || canonicalKey === 'V' || canonicalKey === 'P' || canonicalKey === 'ucb') {
          const val = assignNumericField(canonicalKey, e.value, e.span, diagnostics);
          if (val !== undefined) node[canonicalKey] = val;
        } else if (canonicalKey === 'status') {
          node.status = String(e.value);
        } else if (canonicalKey === 'pv') {
          if (typeof e.value === 'boolean') node.pv = e.value;
          else diagnostics.push(makeError(e.span.start.line, e.span.start.column, `searchTree attribute 'pv' must be true or false`));
        } else if (canonicalKey === 'rule') {
          node.rule = String(e.value);
        } else {
          node.attrs ??= {};
          node.attrs[e.key] = e.value;
        }
      }
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in searchTree node '${idRes.id}'`, bodyLineOffset),
    );
  }

  return { node, meta: nodeMeta };
}

/** Parse a `searchTree` / `mcts` / `tot` / `beam` / `proofTree` diagram into `SearchTreeIR`. */
export function parseSearchTree(
  source: string,
  pre?: PreprocessedTreeSource,
): TreeParseResult<SearchTreeWithMeta> {
  const p = pre ?? preprocessTreeSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, eol, tokens, trailingNewline } = p;
  const { lines, lineStarts } = collectLogicalLines(tokens, comments, body);
  const consumedInlineLines = new Set<number>();
  for (const l of lines) {
    if (l.inlineComment) consumedInlineLines.add(l.endLine);
  }
  const commentCursor = { index: 0 };

  const meta: TreeSyntaxMeta = { eol, trailingNewline, headerOrder: [] };
  const emptyRoot: SearchNode = { id: 'root' };

  if (lines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty searchTree diagram', bodyLineOffset));
    return {
      ir: { type: 'searchTree', keyword: 'searchTree', mode: 'mcts', root: emptyRoot, envelope, meta },
      diagnostics,
    };
  }

  const hdr = lines[0];
  meta.leadingComments = takeCommentsUpTo(comments, commentCursor, hdr.startLine - 1, consumedInlineLines, body, lineStarts);
  if (hdr.inlineComment) meta.headerInlineComment = hdr.inlineComment;

  const keyword = hdr.tokens[0].text;
  if (!SEARCH_TREE_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected searchTree keyword, got '${keyword}'`, bodyLineOffset),
    );
  }
  if (hdr.tokens.length >= 2) {
    const dirTok = hdr.tokens[1];
    if (VALID_DIRECTIONS.has(dirTok.text)) meta.direction = dirTok.text;
    else diagnostics.push(makeError(dirTok.span.start.line, dirTok.span.start.column, `Invalid searchTree direction '${dirTok.text}'`, bodyLineOffset));
  }
  if (hdr.tokens.length > 2) {
    diagnostics.push(
      makeError(hdr.tokens[2].span.start.line, hdr.tokens[2].span.start.column, `Unexpected token '${hdr.tokens[2].text}' in searchTree header`, bodyLineOffset),
    );
  }

  let explicitMode: SearchTreeMode | undefined;
  let collapsePruned: boolean | undefined;
  let highlightPrincipalVariation: boolean | undefined;
  const roots: SearchNode[] = [];
  const stack: Array<{ indent: number; node: SearchNode }> = [];
  const nodeMeta: NodeFormatMeta[] = [];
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
      const modeVal = toks[2]?.text as SearchTreeMode | undefined;
      if (!modeVal || toks.length !== 3 || !VALID_SEARCH_MODES.has(modeVal)) {
        const errTok = toks[2] ?? toks[1];
        diagnostics.push(
          makeError(errTok.span.start.line, errTok.span.start.column, `Invalid searchTree mode '${rawSlice(body, toks[2] ?? toks[1], toks[toks.length - 1])}'`, bodyLineOffset),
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

    if (!nodesStarted && (head === 'collapsePruned' || head === 'highlightPrincipalVariation') && toks[1]?.text === ':') {
      const boolVal = toks.length === 3 ? parseStrictBooleanToken(toks[2]) : null;
      if (boolVal === null) {
        const errTok = toks[2] ?? toks[1];
        diagnostics.push(makeError(errTok.span.start.line, errTok.span.start.column, `${head} must be true or false`, bodyLineOffset));
      } else if (head === 'collapsePruned') {
        collapsePruned = boolVal;
      } else {
        highlightPrincipalVariation = boolVal;
      }
      meta.headerOrder!.push(head);
      if (pendingComments.length > 0) {
        meta.headerComments ??= {};
        meta.headerComments[head] = pendingComments;
      }
      if (line.inlineComment) {
        meta.headerInlineComments ??= {};
        meta.headerInlineComments[head] = line.inlineComment;
      }
      continue;
    }

    nodesStarted = true;
    const parsed = parseSearchNodeLine(line, body, bodyLineOffset, diagnostics);
    if (!parsed) continue;
    if (pendingComments.length > 0) parsed.meta.leadingComments = pendingComments;
    nodeMeta.push(parsed.meta);

    while (stack.length > 0 && stack[stack.length - 1].indent >= line.indent) {
      stack.pop();
    }
    if (stack.length === 0) {
      roots.push(parsed.node);
      if (roots.length > 1) {
        diagnostics.push(
          makeError(
            line.tokens[0].span.start.line,
            line.tokens[0].span.start.column,
            `searchTree must have a single root node (unexpected top-level node '${parsed.node.id}')`,
            bodyLineOffset,
          ),
        );
      }
    } else {
      stack[stack.length - 1].node.children ??= [];
      stack[stack.length - 1].node.children.push(parsed.node);
    }
    stack.push({ indent: line.indent, node: parsed.node });
  }

  meta.eofComments = takeCommentsUpTo(comments, commentCursor, Number.MAX_SAFE_INTEGER, consumedInlineLines, body, lineStarts);
  if (nodeMeta.length > 0) meta.nodeMeta = nodeMeta;

  if (roots.length === 0) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, 'searchTree must declare a root node', bodyLineOffset),
    );
  }

  const resolvedMode = explicitMode ?? defaultModeForSearchKeyword(keyword);
  meta.inferredMode = resolvedMode;
  const irSpan = shiftSpan({ start: hdr.tokens[0].span.start, end: lines[lines.length - 1].tokens.at(-1)!.span.end }, bodyLineOffset);
  const ir: SearchTreeWithMeta = {
    type: 'searchTree',
    keyword,
    mode: resolvedMode,
    ...(collapsePruned !== undefined ? { collapsePruned } : {}),
    ...(highlightPrincipalVariation !== undefined ? { highlightPrincipalVariation } : {}),
    root: roots[0] ?? emptyRoot,
    span: irSpan,
    envelope,
    meta,
  };

  if (roots.length > 0) diagnostics.push(...validate(ir));
  return { ir, diagnostics };
}

/** Serialize a `SearchTreeIR` to lossless, byte-idempotent Mallard text. */
export function serializeSearchTree(ir: SearchTreeWithMeta): string {
  const meta = ir.meta;
  const kw = ir.keyword || 'searchTree';
  const dir = meta ? meta.direction : 'TD';
  const bodyLines: string[] = [];
  if (meta?.leadingComments?.length) bodyLines.push(...meta.leadingComments);

  const headerTail = meta?.headerInlineComment ? ` ${meta.headerInlineComment}` : '';
  bodyLines.push(`${kw}${dir ? ` ${dir}` : ''}${headerTail}`);

  if (meta?.headerOrder) {
    for (const prop of meta.headerOrder) {
      if (meta.headerComments?.[prop]?.length) bodyLines.push(...meta.headerComments[prop]);
      const inline = meta.headerInlineComments?.[prop] ? ` ${meta.headerInlineComments[prop]}` : '';
      if (prop === 'mode') {
        bodyLines.push(`  mode: ${ir.mode}${inline}`);
      } else if (prop === 'collapsePruned' && ir.collapsePruned !== undefined) {
        bodyLines.push(`  collapsePruned: ${String(ir.collapsePruned)}${inline}`);
      } else if (prop === 'highlightPrincipalVariation' && ir.highlightPrincipalVariation !== undefined) {
        bodyLines.push(`  highlightPrincipalVariation: ${String(ir.highlightPrincipalVariation)}${inline}`);
      } else {
        const shared = serializeSharedHeaderProp(prop, meta);
        if (shared !== null) bodyLines.push(...shared.split('\n'));
      }
    }
    if (!meta.headerOrder.includes('mode') && ir.mode !== meta.inferredMode) {
      bodyLines.push(`  mode: ${ir.mode}`);
    }
    if (!meta.headerOrder.includes('collapsePruned') && ir.collapsePruned !== undefined) {
      bodyLines.push(`  collapsePruned: ${String(ir.collapsePruned)}`);
    }
    if (!meta.headerOrder.includes('highlightPrincipalVariation') && ir.highlightPrincipalVariation !== undefined) {
      bodyLines.push(`  highlightPrincipalVariation: ${String(ir.highlightPrincipalVariation)}`);
    }
  } else {
    if (ir.mode !== undefined) bodyLines.push(`  mode: ${ir.mode}`);
    if (ir.collapsePruned !== undefined) bodyLines.push(`  collapsePruned: ${String(ir.collapsePruned)}`);
    if (ir.highlightPrincipalVariation !== undefined) {
      bodyLines.push(`  highlightPrincipalVariation: ${String(ir.highlightPrincipalVariation)}`);
    }
  }

  let nodeIdx = 0;
  const emitNode = (node: SearchNode, depth: number): void => {
    const rawNm = meta?.nodeMeta?.[nodeIdx++];
    const nm = rawNm && (rawNm.id === undefined || rawNm.id === node.id) ? rawNm : undefined;
    if (nm?.leadingComments?.length) bodyLines.push(...nm.leadingComments);
    const indent = '  '.repeat(depth + 1);
    const labelPart = node.label !== undefined ? ` ${formatLabel(node.label, nm?.labelMarkdown)}` : '';

    const presentBuiltins = SEARCH_DEFAULT_ORDER.filter((k) => node[k as keyof SearchNode] !== undefined);
    const keys = collectOrderedAttrKeys(node.attrs, nm, SEARCH_PROMOTED_KEYS, presentBuiltins);
    const pairs: Array<{ key: string; value: unknown; rawNum?: string; quoted?: boolean }> = [];
    for (const k of keys) {
      const val =
        k === 'N' || k === 'V' || k === 'P' || k === 'ucb' || k === 'status' || k === 'pv' || k === 'rule'
          ? node[k]
          : node.attrs?.[k];
      if (val === undefined) continue;
      const outKey = k === 'ucb' && nm?.ucbKey ? nm.ucbKey : k;
      pairs.push({
        key: outKey,
        value: val,
        rawNum: nm?.rawNumbers?.[k],
        quoted: nm?.quotedAttrs?.[k],
      });
    }
    const attrPart = formatAttrPairs(pairs);
    const tail = nm?.inlineComment ? ` ${nm.inlineComment}` : '';
    bodyLines.push(`${indent}${node.id}${labelPart}${attrPart}${tail}`);
    for (const child of node.children ?? []) {
      emitNode(child, depth + 1);
    }
  };

  if (ir.root) emitNode(ir.root, 0);
  if (meta?.eofComments?.length) bodyLines.push(...meta.eofComments);
  return serializeWithTreeEnvelope(ir.envelope, kw, bodyLines, meta);
}
