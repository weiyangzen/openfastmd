import { validate } from '@mallard/core';
import type { Diagnostic, SourceSpan, Token } from '@mallard/spec';
import {
  collectOrderedAttrKeys,
  collectLogicalLines,
  findClosingBracket,
  findClosingParen,
  formatAttrPairs,
  formatLabel,
  makeError,
  parseAttributeBlock,
  parseLabelToken,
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
  BehaviorNode,
  BehaviorNodeKind,
  BehaviorTreeWithMeta,
  NodeFormatMeta,
  TreeParseResult,
  TreeSyntaxMeta,
} from './types.ts';

export const BEHAVIOR_TREE_KEYWORDS: readonly string[] = Object.freeze(['behaviorTree', 'bt']);

const BT_VALID_KINDS = new Set<string>([
  'seq',
  'fallback',
  'parallel',
  'reactiveSeq',
  'reactiveFallback',
  'retry',
  'timeout',
  'inverter',
  'guard',
  'humanGate',
  'act',
  'cond',
]);
const BT_DECORATORS = new Set<string>(['retry', 'timeout', 'inverter', 'guard', 'humanGate']);
const BT_SKIP_ATTRS = new Set<string>(['status', 'arg']);
const BT_DEFAULT_PREFIX = ['status'];

function parseParallelThreshold(
  inner: string,
  nodeSpan: SourceSpan,
  diagnostics: Diagnostic[],
): { m?: number; n?: number } {
  const slash = inner.indexOf('/');
  if (slash === -1) {
    diagnostics.push(
      makeError(nodeSpan.start.line, nodeSpan.start.column, `parallel(${inner}) must use parallel(m/n) syntax`, 0, 'E_BT_PARALLEL_THRESHOLD'),
    );
    return {};
  }
  const mStr = inner.slice(0, slash).trim();
  const nStr = inner.slice(slash + 1).trim();
  const m = /^-?[0-9]+(?:\.[0-9]+)?$/.test(mStr) ? Number(mStr) : Number.NaN;
  const n = /^-?[0-9]+(?:\.[0-9]+)?$/.test(nStr) ? Number(nStr) : Number.NaN;
  if (Number.isNaN(m) || Number.isNaN(n)) {
    diagnostics.push(
      makeError(nodeSpan.start.line, nodeSpan.start.column, `parallel(${inner}) bounds must be integers`, 0, 'E_BT_PARALLEL_THRESHOLD'),
    );
    return {};
  }
  return { m, n };
}

function parseBehaviorNodeLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): { node: BehaviorNode; meta: NodeFormatMeta } | null {
  const toks = line.tokens;
  const idRes = readNodeIdentifier(toks, 0, body);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Expected node id in behaviorTree, got '${toks[0].text}'`, bodyLineOffset),
    );
    return null;
  }

  let pos = idRes.nextIdx;
  if (toks[pos]?.kind !== 'punct' || toks[pos].text !== ':') {
    const errTok = toks[pos] ?? toks[pos - 1];
    diagnostics.push(
      makeError(errTok.span.start.line, errTok.span.start.column, `Expected ':' after behaviorTree node id '${idRes.id}'`, bodyLineOffset),
    );
    return null;
  }
  pos++;

  const kindTok = toks[pos];
  if (!kindTok || kindTok.kind !== 'word') {
    const errTok = kindTok ?? toks[pos - 1];
    diagnostics.push(
      makeError(errTok.span.start.line, errTok.span.start.column, `Expected node kind after '${idRes.id}:'`, bodyLineOffset),
    );
    return null;
  }
  const kind = kindTok.text as BehaviorNodeKind;
  if (!BT_VALID_KINDS.has(kind)) {
    diagnostics.push(
      makeError(kindTok.span.start.line, kindTok.span.start.column, `Unknown behaviorTree node kind '${kind}'`, bodyLineOffset),
    );
  }
  pos++;

  const lastTok = toks[toks.length - 1];
  const span: SourceSpan = shiftSpan({ start: toks[0].span.start, end: lastTok.span.end }, bodyLineOffset);

  let m: number | undefined;
  let n: number | undefined;
  let decoratorArg: string | undefined;

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '(') {
    const closeIdx = findClosingParen(toks, pos);
    if (closeIdx !== -1) {
      const inner = body.slice(toks[pos].span.end.offset, toks[closeIdx].span.start.offset).trim();
      if (kind === 'parallel') {
        const parsed = parseParallelThreshold(inner, span, diagnostics);
        m = parsed.m;
        n = parsed.n;
      } else {
        decoratorArg = inner;
      }
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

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

  let status: string | undefined;
  let attrs: Record<string, unknown> | undefined;
  const nodeMeta: NodeFormatMeta = {
    id: idRes.id,
    ...(labelMarkdown ? { labelMarkdown: true } : {}),
    ...(line.inlineComment ? { inlineComment: line.inlineComment } : {}),
  };

  if (decoratorArg !== undefined) {
    attrs = { arg: decoratorArg };
  }

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingBracket(toks, pos);
    if (closeIdx !== -1) {
      const entries = parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, diagnostics);
      nodeMeta.attrOrder = [];
      for (const e of entries) {
        nodeMeta.attrOrder.push(e.key);
        if (e.quoted) {
          nodeMeta.quotedAttrs ??= {};
          nodeMeta.quotedAttrs[e.key] = true;
        }
        if (e.rawNum !== undefined) {
          nodeMeta.rawNumbers ??= {};
          nodeMeta.rawNumbers[e.key] = e.rawNum;
        }
        if (e.key === 'status') {
          status = String(e.value);
        } else {
          attrs ??= {};
          attrs[e.key] = e.value;
        }
      }
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in behaviorTree node '${idRes.id}'`, bodyLineOffset),
    );
  }

  const node: BehaviorNode = {
    id: idRes.id,
    kind,
    ...(label !== undefined ? { label } : {}),
    ...(m !== undefined ? { m } : {}),
    ...(n !== undefined ? { n } : {}),
    ...(status !== undefined ? { status } : {}),
    ...(attrs && Object.keys(attrs).length > 0 ? { attrs } : {}),
    span,
  };
  return { node, meta: nodeMeta };
}

/** Parse a `behaviorTree` (or `bt`) diagram into a validated `BehaviorTreeIR`. */
export function parseBehaviorTree(
  source: string,
  pre?: PreprocessedTreeSource,
): TreeParseResult<BehaviorTreeWithMeta> {
  const p = pre ?? preprocessTreeSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, eol, tokens, trailingNewline } = p;
  const { lines, lineStarts } = collectLogicalLines(tokens, comments, body);
  const consumedInlineLines = new Set<number>();
  for (const l of lines) {
    if (l.inlineComment) consumedInlineLines.add(l.endLine);
  }
  const commentCursor = { index: 0 };

  const meta: TreeSyntaxMeta = { eol, trailingNewline, headerOrder: [] };
  const emptyRoot: BehaviorNode = { id: 'root', kind: 'seq' };

  if (lines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty behaviorTree diagram', bodyLineOffset));
    return { ir: { type: 'behaviorTree', keyword: 'behaviorTree', root: emptyRoot, envelope, meta }, diagnostics };
  }

  const hdr = lines[0];
  meta.leadingComments = takeCommentsUpTo(comments, commentCursor, hdr.startLine - 1, consumedInlineLines, body, lineStarts);
  if (hdr.inlineComment) meta.headerInlineComment = hdr.inlineComment;

  const keyword = hdr.tokens[0].text;
  if (!BEHAVIOR_TREE_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected 'behaviorTree' or 'bt', got '${keyword}'`, bodyLineOffset),
    );
  }
  if (hdr.tokens.length >= 2) {
    const dirTok = hdr.tokens[1];
    if (VALID_DIRECTIONS.has(dirTok.text)) meta.direction = dirTok.text;
    else diagnostics.push(makeError(dirTok.span.start.line, dirTok.span.start.column, `Invalid behaviorTree direction '${dirTok.text}'`, bodyLineOffset));
  }
  if (hdr.tokens.length > 2) {
    diagnostics.push(
      makeError(hdr.tokens[2].span.start.line, hdr.tokens[2].span.start.column, `Unexpected token '${hdr.tokens[2].text}' in behaviorTree header`, bodyLineOffset),
    );
  }

  const roots: BehaviorNode[] = [];
  const stack: Array<{ indent: number; node: BehaviorNode }> = [];
  const nodeMeta: NodeFormatMeta[] = [];

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    const pendingComments = takeCommentsUpTo(comments, commentCursor, line.startLine - 1, consumedInlineLines, body, lineStarts);
    if (tryParseSharedHeaderProp(line, body, bodyLineOffset, meta, diagnostics)) {
      if (pendingComments.length > 0) {
        meta.headerComments ??= {};
        const key = meta.headerOrder![meta.headerOrder!.length - 1];
        meta.headerComments[key] = pendingComments;
      }
      continue;
    }

    const parsed = parseBehaviorNodeLine(line, body, bodyLineOffset, diagnostics);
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
            `behaviorTree must have a single root node (unexpected top-level node '${parsed.node.id}')`,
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
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, 'behaviorTree must declare a root node', bodyLineOffset),
    );
  }

  const irSpan = shiftSpan({ start: hdr.tokens[0].span.start, end: lines[lines.length - 1].tokens.at(-1)!.span.end }, bodyLineOffset);
  const ir: BehaviorTreeWithMeta = {
    type: 'behaviorTree',
    keyword,
    root: roots[0] ?? emptyRoot,
    span: irSpan,
    envelope,
    meta,
  };

  if (roots.length > 0) diagnostics.push(...validate(ir));
  return { ir, diagnostics };
}

function formatBehaviorKind(node: BehaviorNode): string {
  if (node.kind === 'parallel' && (node.m !== undefined || node.n !== undefined)) {
    return `parallel(${String(node.m ?? '')}/${String(node.n ?? '')})`;
  }
  const arg = node.attrs?.arg;
  if (BT_DECORATORS.has(node.kind) && typeof arg === 'string' && arg.length > 0) {
    return `${node.kind}(${arg})`;
  }
  return node.kind;
}

/** Serialize a `BehaviorTreeIR` to lossless, byte-idempotent Mallard text. */
export function serializeBehaviorTree(ir: BehaviorTreeWithMeta): string {
  const meta = ir.meta;
  const kw = ir.keyword || 'behaviorTree';
  const dir = meta ? meta.direction : 'TD';
  const bodyLines: string[] = [];
  if (meta?.leadingComments?.length) bodyLines.push(...meta.leadingComments);

  const headerTail = meta?.headerInlineComment ? ` ${meta.headerInlineComment}` : '';
  bodyLines.push(`${kw}${dir ? ` ${dir}` : ''}${headerTail}`);

  if (meta?.headerOrder) {
    for (const prop of meta.headerOrder) {
      if (meta.headerComments?.[prop]?.length) bodyLines.push(...meta.headerComments[prop]);
      const shared = serializeSharedHeaderProp(prop, meta);
      if (shared !== null) bodyLines.push(...shared.split('\n'));
    }
  }

  let nodeIdx = 0;
  const emitNode = (node: BehaviorNode, depth: number): void => {
    const rawNm = meta?.nodeMeta?.[nodeIdx++];
    const nm = rawNm && (rawNm.id === undefined || rawNm.id === node.id) ? rawNm : undefined;
    if (nm?.leadingComments?.length) bodyLines.push(...nm.leadingComments);
    const indent = '  '.repeat(depth + 1);
    const kindSpec = formatBehaviorKind(node);
    const labelPart = node.label !== undefined ? ` ${formatLabel(node.label, nm?.labelMarkdown)}` : '';

    const syntheticPrefix = node.status !== undefined ? BT_DEFAULT_PREFIX : [];
    const skip = BT_DECORATORS.has(node.kind) ? BT_SKIP_ATTRS : new Set(['status']);
    const keys = collectOrderedAttrKeys(node.attrs, nm, skip, syntheticPrefix);
    const pairs: Array<{ key: string; value: unknown; rawNum?: string; quoted?: boolean }> = [];
    for (const k of keys) {
      const val = k === 'status' ? node.status : node.attrs?.[k];
      if (val === undefined) continue;
      pairs.push({
        key: k,
        value: val,
        rawNum: nm?.rawNumbers?.[k],
        quoted: nm?.quotedAttrs?.[k],
      });
    }
    const attrPart = formatAttrPairs(pairs);
    const tail = nm?.inlineComment ? ` ${nm.inlineComment}` : '';
    bodyLines.push(`${indent}${node.id}: ${kindSpec}${labelPart}${attrPart}${tail}`);
    for (const child of node.children ?? []) {
      emitNode(child, depth + 1);
    }
  };

  if (ir.root) emitNode(ir.root, 0);
  if (meta?.eofComments?.length) bodyLines.push(...meta.eofComments);
  return serializeWithTreeEnvelope(ir.envelope, kw, bodyLines, meta);
}
