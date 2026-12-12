import {
  createDiagnostic,
  lex,
  SPEC_DIAGNOSTIC_CODES,
} from '@mallard/spec';
import type { CommentLine, Diagnostic, SourceSpan, Token } from '@mallard/spec';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DecodedFence } from '@mallard/envelope';
import type {
  ClassAssignDecl,
  ClassDefDecl,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyIR,
  GraphNodeIR,
  StyleDecl,
} from './types.ts';

export interface PreprocessedSource {
  envelope: DecodedFence;
  body: string;
  bodyLineOffset: number;
  tokens: Token[];
  comments: CommentLine[];
  diagnostics: Diagnostic[];
  trailingNewline: boolean;
}

export function shiftSpan(span: SourceSpan, lineOffset: number): SourceSpan {
  if (lineOffset === 0) return span;
  return {
    start: {
      offset: span.start.offset,
      line: span.start.line + lineOffset,
      column: span.start.column,
    },
    end: {
      offset: span.end.offset,
      line: span.end.line + lineOffset,
      column: span.end.column,
    },
  };
}

export function shiftDiagnostic(diag: Diagnostic, lineOffset: number): Diagnostic {
  if (lineOffset === 0 || diag.line <= 0) return diag;
  return {
    ...diag,
    line: diag.line + lineOffset,
  };
}

export function makeError(
  line: number,
  column: number,
  message: string,
  lineOffset = 0,
  code: string = SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
): Diagnostic {
  return createDiagnostic(
    code,
    'error',
    Math.max(1, line + lineOffset),
    Math.max(1, column),
    message,
  );
}

/**
 * Decode envelope/frontmatter via `@mallard/envelope` and tokenize body via `@mallard/spec` `lex()`.
 * Preserves exact 1-based line offsets across frontmatter boundaries.
 */
export function preprocessSource(source: string): PreprocessedSource {
  const envelope = decodeFence(source);
  const body = envelope.body;
  const prefix = source.slice(0, Math.max(0, source.length - body.length));
  let bodyLineOffset = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] === '\n') bodyLineOffset++;
  }
  const lexResult = lex(body);
  const tokens = lexResult.tokens.filter(
    (t) => t.kind !== 'indent' && t.kind !== 'dedent',
  );
  const diagnostics: Diagnostic[] = [
    ...envelope.diagnostics,
    ...lexResult.diagnostics.map((d) => shiftDiagnostic(d, bodyLineOffset)),
  ];
  return {
    envelope,
    body,
    bodyLineOffset,
    tokens,
    comments: lexResult.comments,
    diagnostics,
    trailingNewline: source.endsWith('\n'),
  };
}

export function isAdjacent(a: Token, b: Token): boolean {
  return a.span.end.offset === b.span.start.offset;
}

export function rawSlice(body: string, first: Token, last: Token): string {
  return body.slice(first.span.start.offset, last.span.end.offset);
}

export interface TokenLine {
  line: number;
  tokens: Token[];
  comments: CommentLine[];
}

/**
 * Group body tokens by starting line while accounting for multiline tokens (`string`, `markdownString`)
 * and attaching verbatim `comments` from `@mallard/spec` `lex()`.
 */
export function buildCommentIndex(comments: readonly CommentLine[]): Map<number, CommentLine[]> {
  const map = new Map<number, CommentLine[]>();
  for (const c of comments) {
    const arr = map.get(c.line);
    if (arr) arr.push(c);
    else map.set(c.line, [c]);
  }
  return map;
}

export function isDirectiveText(text: string): boolean {
  return text.startsWith('%%{') && text.endsWith('}%%');
}

export function commentToStatement(c: CommentLine): GenericStatementAST {
  return {
    kind: isDirectiveText(c.text) ? 'directive' : 'comment',
    data: { text: c.text },
  };
}

/**
 * Split a flat token stream into logical statement token slices separated by newlines or `;`
 * outside brackets, while keeping comments before/after statements in exact relative order.
 */
export interface LogicalLine {
  startLine: number;
  endLine: number;
  tokens: Token[];
  terminatedBySemi: boolean;
}

export function collectLogicalStatements(
  tokens: readonly Token[],
  body: string,
  allowSemicolonSplit = true,
): LogicalLine[] {
  const out: LogicalLine[] = [];
  let cur: Token[] = [];
  let metaBraceDepth = 0;
  let inAccDescrBlock = false;
  let bracketDepth = 0;
  let parenDepth = 0;

  const flush = (terminatedBySemi: boolean): void => {
    if (cur.length === 0) return;
    out.push({
      startLine: cur[0].span.start.line,
      endLine: cur[cur.length - 1].span.end.line,
      tokens: cur,
      terminatedBySemi,
    });
    cur = [];
  };

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t.kind === 'newline') {
      if (metaBraceDepth === 0 && !inAccDescrBlock && bracketDepth === 0 && parenDepth === 0) {
        flush(false);
      }
      continue;
    }
    if (t.kind === 'punct') {
      const prev = cur[cur.length - 1];
      if (t.text === '{') {
        if (cur.length === 1 && cur[0].text === 'accDescr') {
          inAccDescrBlock = true;
        } else if (prev && prev.text === '@' && isAdjacent(prev, t)) {
          metaBraceDepth++;
        } else if (metaBraceDepth > 0) {
          metaBraceDepth++;
        }
      } else if (t.text === '}') {
        if (inAccDescrBlock) {
          inAccDescrBlock = false;
        } else if (metaBraceDepth > 0) {
          metaBraceDepth--;
        }
      } else if (!inAccDescrBlock) {
        if (t.text === '[') bracketDepth++;
        else if (t.text === ']' && bracketDepth > 0) bracketDepth--;
        else if (t.text === '(') parenDepth++;
        else if (t.text === ')' && parenDepth > 0) parenDepth--;
        else if (
          allowSemicolonSplit &&
          t.text === ';' &&
          metaBraceDepth === 0 &&
          bracketDepth === 0 &&
          parenDepth === 0
        ) {
          const head = cur[0]?.text;
          const nextTok = tokens[i + 1];
          if (
            (head === 'style' || head === 'classDef' || head === 'linkStyle') &&
            prev &&
            nextTok &&
            nextTok.kind !== 'newline' &&
            nextTok.span.start.line === t.span.start.line &&
            rawHasMidLineHashSemi(body, cur[0].span.start.offset, t.span.end.offset)
          ) {
            cur.push(t);
            continue;
          }
          flush(true);
          continue;
        }
      }
    }
    cur.push(t);
  }
  flush(false);
  return out;
}

function rawHasMidLineHashSemi(body: string, startOff: number, semiEndOff: number): boolean {
  const seg = body.slice(startOff, semiEndOff);
  return /#\w+;$/.test(seg);
}

/** Merge/upsert a node into IR node list and map in first-appearance order. */
export function ensureNode(
  nodes: GraphNodeIR[],
  nodeMap: Map<string, GraphNodeIR>,
  id: string,
  span?: SourceSpan,
): GraphNodeIR {
  let node = nodeMap.get(id);
  if (!node) {
    node = { id, ...(span ? { span } : {}) };
    nodeMap.set(id, node);
    nodes.push(node);
  }
  return node;
}

export function addNodeClass(node: GraphNodeIR, className: string): void {
  if (!node.classes) node.classes = [];
  if (!node.classes.includes(className)) node.classes.push(className);
}

export function addNodeStyles(node: GraphNodeIR, styles: readonly string[]): void {
  if (!node.styles) node.styles = [];
  for (const s of styles) {
    if (s) node.styles.push(s);
  }
}

/**
 * Parse shared accessibility statements (`accTitle: ...`, `accDescr: ...`, `accDescr { ... }`).
 * Returns consumed line count (`>= 1`) or `0` if not an accessibility statement.
 */
export function tryParseAccOrTitle(
  lines: readonly LogicalLine[],
  idx: number,
  body: string,
  bodyLineOffset: number,
  ir: GraphFamilyIR,
  diagnostics: Diagnostic[],
  outStmts: GenericStatementAST[],
  allowTitle = false,
): number {
  const line = lines[idx];
  const toks = line.tokens;
  if (toks.length === 0) return 0;
  const head = toks[0].text;

  if (head === 'accTitle' && toks[1]?.text === ':') {
    const val = toks.length > 2
      ? rawSlice(body, toks[2], toks[toks.length - 1]).trim()
      : '';
    ir.accTitle = val;
    outStmts.push({ kind: 'accTitle', data: { value: val } });
    return 1;
  }

  if (head === 'accDescr') {
    if (toks[1]?.text === ':') {
      const val = toks.length > 2
        ? rawSlice(body, toks[2], toks[toks.length - 1]).trim()
        : '';
      ir.accDescr = val;
      ir.accDescrBlock = false;
      outStmts.push({ kind: 'accDescr', data: { value: val, multiline: false } });
      return 1;
    }
    if (toks[1]?.text === '{') {
      const closeTok = toks[toks.length - 1];
      if (closeTok?.text !== '}') {
        diagnostics.push(
          makeError(toks[1].span.start.line, toks[1].span.start.column, 'Unclosed accDescr { ... } block', bodyLineOffset),
        );
        return 1;
      }
      const rawInner = body.slice(toks[1].span.end.offset, closeTok.span.start.offset);
      const val = rawInner
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .join('\n');
      ir.accDescr = val;
      ir.accDescrBlock = true;
      outStmts.push({
        kind: 'accDescr',
        data: { value: val, rawInner, multiline: true },
      });
      return 1;
    }
  }

  if (allowTitle && head === 'title') {
    const startTok = toks[1]?.text === ':' ? toks[2] : toks[1];
    const val = startTok ? rawSlice(body, startTok, toks[toks.length - 1]).trim() : '';
    ir.title = val;
    outStmts.push({ kind: 'title', data: { value: val, colon: toks[1]?.text === ':' } });
    return 1;
  }

  return 0;
}

const VALID_DIRECTIONS = new Set(['TB', 'TD', 'BT', 'RL', 'LR']);

export function tryParseDirection(
  toks: readonly Token[],
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): { direction: string } | null {
  if (toks[0]?.text !== 'direction') return null;
  if (toks.length !== 2 || !VALID_DIRECTIONS.has(toks[1].text)) {
    diagnostics.push(
      makeError(
        toks[0].span.start.line,
        toks[0].span.start.column,
        `Invalid direction statement`,
        bodyLineOffset,
      ),
    );
    return { direction: toks[1]?.text ?? 'TB' };
  }
  return { direction: toks[1].text };
}

/**
 * Parse `classDef <id> <styles>`, `class <id1,id2> <cls>`, or `style <id1,id2> <styles>`.
 */
export function tryParseSharedStyleStmt(
  toks: readonly Token[],
  body: string,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
):
  | { kind: 'classDef'; decl: ClassDefDecl }
  | { kind: 'classAssign'; decl: ClassAssignDecl }
  | { kind: 'style'; decl: StyleDecl }
  | null {
  const head = toks[0]?.text;
  if (head !== 'classDef' && head !== 'class' && head !== 'style') return null;

  if (head === 'classDef') {
    if (toks.length < 3) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Incomplete classDef statement', bodyLineOffset));
      return null;
    }
    const id = toks[1].text;
    const rawRest = rawSlice(body, toks[2], toks[toks.length - 1]).trim();
    if (/#\w+;\s*\S/.test(rawRest)) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid semicolon inside classDef color value', bodyLineOffset));
      return null;
    }
    const cleanRest = rawRest.replace(/;+$/, '').trim();
    const styles = splitStyleList(cleanRest);
    return {
      kind: 'classDef',
      decl: { id, styles, ...(rawRest !== cleanRest ? { rawStyles: rawRest } : {}) } as ClassDefDecl,
    };
  }

  if (head === 'style') {
    if (toks.length < 3) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Incomplete style statement', bodyLineOffset));
      return null;
    }
    const targetEnd = toks[1].span.end.offset;
    const targets: string[] = [toks[1].text];
    let pos = 2;
    while (pos + 1 < toks.length && toks[pos].text === ',') {
      targets.push(toks[pos + 1].text);
      pos += 2;
    }
    if (pos >= toks.length) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Missing style properties', bodyLineOffset));
      return null;
    }
    const rawRest = rawSlice(body, toks[pos], toks[toks.length - 1]).replace(/;+$/, '').trim();
    if (/#\w+;\s*\S/.test(rawRest) || (targetEnd >= 0 && /#\w+;/.test(rawRest) && toks.some((t) => t.text === 'style' && t !== toks[0]))) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid semicolon after hex color in style statement', bodyLineOffset));
      return null;
    }
    const styles = splitStyleList(rawRest);
    return { kind: 'style', decl: { targets, styles } };
  }

  // head === 'class'
  if (toks.length < 3) return null;
  if (toks.some((t) => t.text === '{' || t.text === '[' || t.text === '~' || t.text === '`' || t.text === ':')) return null;
  const targetStart = toks[1];
  const targets: string[] = [toks[1].text];
  let pos = 2;
  while (pos + 1 < toks.length && toks[pos].text === ',') {
    targets.push(toks[pos + 1].text);
    pos += 2;
  }
  if (pos >= toks.length) {
    return null;
  }
  const rawTargets = rawSlice(body, targetStart, toks[pos - 1]).trim();
  const classNames = rawSlice(body, toks[pos], toks[toks.length - 1])
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (classNames.length === 0) return null;
  return {
    kind: 'classAssign',
    decl: { targets, classNames, syntax: 'class', rawTargets } as ClassAssignDecl,
  };
}

export function splitStyleList(raw: string): string[] {
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Flush comment lines up to `upToLine` (inclusive) into AST statements. */
export function flushCommentsUpTo(
  comments: readonly CommentLine[],
  cursor: { index: number },
  upToLine: number,
  outStmts: GenericStatementAST[],
): void {
  while (cursor.index < comments.length && comments[cursor.index].line <= upToLine) {
    outStmts.push(commentToStatement(comments[cursor.index]));
    cursor.index++;
  }
}

export function takeInlineComment(
  comments: readonly CommentLine[],
  cursor: { index: number },
  line: number,
): string | undefined {
  if (cursor.index < comments.length && comments[cursor.index].line === line) {
    const c = comments[cursor.index];
    if (!isDirectiveText(c.text)) {
      cursor.index++;
      return c.text;
    }
  }
  return undefined;
}

export function serializeSharedStatement(stmt: GenericStatementAST, indent: string): string[] | null {
  const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
  switch (stmt.kind) {
    case 'comment':
    case 'directive':
      return [String(stmt.data.text ?? '')];
    case 'accTitle':
      return [`${indent}accTitle: ${String(stmt.data.value ?? '')}${tail}`];
    case 'accDescr': {
      const val = String(stmt.data.value ?? '');
      if (stmt.data.multiline) {
        const innerLines = val ? val.split('\n').map((l) => `${indent}  ${l}`) : [];
        return [`${indent}accDescr {`, ...innerLines, `${indent}}${tail}`];
      }
      return [`${indent}accDescr: ${val}${tail}`];
    }
    case 'title': {
      const val = String(stmt.data.value ?? '');
      const colon = stmt.data.colon ? ': ' : ' ';
      return [`${indent}title${colon}${val}${tail}`];
    }
    case 'direction':
      return [`${indent}direction ${String(stmt.data.direction ?? 'TB')}${tail}`];
    case 'classDef': {
      const d = stmt.data as unknown as ClassDefDecl & { rawStyles?: string };
      const bodyStr = d.rawStyles ?? d.styles.join(',');
      return [`${indent}classDef ${d.id} ${bodyStr}${tail}`];
    }
    case 'classAssign': {
      const d = stmt.data as unknown as ClassAssignDecl & { rawTargets?: string };
      if (d.syntax === 'cssClass') {
        const list = d.targets.join(', ');
        return [`${indent}cssClass "${list}" ${d.classNames.join(',')}${tail}`];
      }
      const targetStr = d.rawTargets ?? d.targets.join(',');
      return [`${indent}class ${targetStr} ${d.classNames.join(',')}${tail}`];
    }
    case 'style': {
      const d = stmt.data as unknown as StyleDecl;
      return [`${indent}style ${d.targets.join(',')} ${d.styles.join(',')}${tail}`];
    }
    default:
      return null;
  }
}

export function serializeWithEnvelope(ir: GraphFamilyIR, bodyLines: readonly string[]): string {
  const rawBody = bodyLines.join('\n') + (bodyLines.length > 0 ? '\n' : '');
  const envelope: DecodedFence = ir.envelope ?? {
    frontmatter: null,
    mallard: null,
    init: null,
    accTitle: ir.accTitle ?? null,
    accDescr: ir.accDescr ?? null,
    keyword: ir.keyword,
    body: rawBody,
    diagnostics: [],
  };
  return encodeFence({
    ...envelope,
    keyword: ir.keyword,
    body: rawBody,
  });
}

export function buildEmptyIr(
  type: GraphFamilyIR['type'],
  keyword: string,
  envelope: DecodedFence,
): GraphFamilyIR {
  return {
    type,
    keyword,
    directed: true,
    nodes: [],
    edges: [],
    subgraphs: [],
    statements: [],
    envelope,
  };
}

export function addEdgeToIr(
  edges: GraphEdgeIR[],
  edge: GraphEdgeIR,
): void {
  edges.push(edge);
}
