import type { Diagnostic, Token } from '@mallard/spec';
import {
  addEdgeToIr,
  addNodeClass,
  buildEmptyIr,
  collectLogicalStatements,
  ensureNode,
  flushCommentsUpTo,
  isAdjacent,
  makeError,
  preprocessSource,
  rawSlice,
  serializeSharedStatement,
  serializeWithEnvelope,
  shiftSpan,
  takeInlineComment,
  tryParseAccOrTitle,
  tryParseDirection,
  tryParseSharedStyleStmt,
} from './shared.ts';
import type { PreprocessedSource } from './shared.ts';
import type {
  ErAttributeSpec,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyIR,
  GraphFamilyParseResult,
  GraphNodeIR,
} from './types.ts';

interface ErEntityName {
  id: string;
  quoted: boolean;
  alias?: string;
  aliasQuoted?: boolean;
  inlineClasses: string[];
  nextIdx: number;
}

const VALID_LEFT_CARD = new Map<string, string>([
  ['||', 'ONLY_ONE'],
  ['|o', 'ZERO_OR_ONE'],
  ['o|', 'ZERO_OR_ONE'],
  ['}|', 'ONE_OR_MORE'],
  ['|{', 'ONE_OR_MORE'],
  ['}o', 'ZERO_OR_MORE'],
  ['o{', 'ZERO_OR_MORE'],
]);

const WORD_CARD_PHRASES: Array<{ words: string[]; value: string }> = [
  { words: ['only', 'one'], value: 'ONLY_ONE' },
  { words: ['zero', 'or', 'one'], value: 'ZERO_OR_ONE' },
  { words: ['one', 'or', 'zero'], value: 'ZERO_OR_ONE' },
  { words: ['zero', 'or', 'more'], value: 'ZERO_OR_MORE' },
  { words: ['zero', 'or', 'many'], value: 'ZERO_OR_MORE' },
  { words: ['one', 'or', 'more'], value: 'ONE_OR_MORE' },
  { words: ['one', 'or', 'many'], value: 'ONE_OR_MORE' },
  { words: ['one'], value: 'ONLY_ONE' },
  { words: ['many'], value: 'ONE_OR_MORE' },
];

function isErIdPart(t: Token, prev: Token | undefined, next: Token | undefined): boolean {
  if (t.kind === 'word' || t.kind === 'number') return true;
  if (t.kind === 'punct' && (t.text === '-' || t.text === '_')) {
    return Boolean(
      prev &&
      next &&
      isAdjacent(prev, t) &&
      isAdjacent(t, next) &&
      (next.kind === 'word' || next.kind === 'number'),
    );
  }
  return false;
}

function parseErEntityRef(
  toks: readonly Token[],
  startIdx: number,
  body: string,
  lineOffset: number,
  allowAlias: boolean,
  diagnostics: Diagnostic[],
): ErEntityName | null {
  const first = toks[startIdx];
  if (!first) return null;

  let id = '';
  let quoted = false;
  let i = startIdx;

  if (first.kind === 'string') {
    const rawInside = first.text.slice(1, -1);
    if (/[%\\\r\n\v\b]/.test(rawInside)) {
      diagnostics.push(
        makeError(
          first.span.start.line,
          first.span.start.column,
          'Invalid character (% or escape) in ER quoted entity name',
          lineOffset,
        ),
      );
    }
    id = first.value ?? rawInside;
    quoted = true;
    i = startIdx + 1;
  } else if (first.kind === 'word' || first.kind === 'number') {
    i = startIdx + 1;
    while (
      i < toks.length &&
      isAdjacent(toks[i - 1], toks[i]) &&
      isErIdPart(toks[i], toks[i - 1], toks[i + 1])
    ) {
      i++;
    }
    id = rawSlice(body, first, toks[i - 1]);
  } else {
    return null;
  }

  let alias: string | undefined;
  let aliasQuoted = false;
  if (allowAlias && toks[i]?.text === '[') {
    let close = -1;
    for (let j = i + 1; j < toks.length; j++) {
      if (toks[j].text === ']') {
        close = j;
        break;
      }
    }
    if (close === -1) {
      diagnostics.push(makeError(toks[i].span.start.line, toks[i].span.start.column, 'Unclosed entity alias [...]', lineOffset));
    } else {
      const inner = toks.slice(i + 1, close);
      if (inner.length === 1 && inner[0].kind === 'string') {
        alias = inner[0].value ?? inner[0].text.slice(1, -1);
        aliasQuoted = true;
      } else {
        alias = body.slice(toks[i].span.end.offset, toks[close].span.start.offset).trim();
      }
      i = close + 1;
    }
  }

  const inlineClasses: string[] = [];
  if (
    i + 3 < toks.length &&
    toks[i].text === ':' &&
    toks[i + 1].text === ':' &&
    toks[i + 2].text === ':' &&
    isAdjacent(toks[i], toks[i + 1]) &&
    isAdjacent(toks[i + 1], toks[i + 2]) &&
    isAdjacent(toks[i + 2], toks[i + 3])
  ) {
    inlineClasses.push(toks[i + 3].text);
    i += 4;
  }

  return {
    id,
    quoted,
    ...(alias !== undefined ? { alias, aliasQuoted } : {}),
    inlineClasses,
    nextIdx: i,
  };
}

function matchWordCardinality(
  toks: readonly Token[],
  startIdx: number,
  body: string,
): { value: string; raw: string; nextIdx: number } | null {
  const t0 = toks[startIdx];
  if (!t0) return null;

  // `many(0)` or `many(1)`
  if (
    t0.text === 'many' &&
    toks[startIdx + 1]?.text === '(' &&
    (toks[startIdx + 2]?.text === '0' || toks[startIdx + 2]?.text === '1') &&
    toks[startIdx + 3]?.text === ')' &&
    isAdjacent(t0, toks[startIdx + 1]) &&
    isAdjacent(toks[startIdx + 1], toks[startIdx + 2]) &&
    isAdjacent(toks[startIdx + 2], toks[startIdx + 3])
  ) {
    return {
      value: toks[startIdx + 2].text === '0' ? 'ZERO_OR_MORE' : 'ONE_OR_MORE',
      raw: rawSlice(body, t0, toks[startIdx + 3]),
      nextIdx: startIdx + 4,
    };
  }

  // `0+`, `1+`, `1`
  if (t0.kind === 'number') {
    if (toks[startIdx + 1]?.text === '+' && isAdjacent(t0, toks[startIdx + 1])) {
      if (t0.text === '0') return { value: 'ZERO_OR_MORE', raw: '0+', nextIdx: startIdx + 2 };
      if (t0.text === '1') return { value: 'ONE_OR_MORE', raw: '1+', nextIdx: startIdx + 2 };
    }
    if (t0.text === '1') return { value: 'ONLY_ONE', raw: '1', nextIdx: startIdx + 1 };
  }

  for (const phrase of WORD_CARD_PHRASES) {
    if (startIdx + phrase.words.length > toks.length) continue;
    let ok = true;
    for (let k = 0; k < phrase.words.length; k++) {
      if (toks[startIdx + k].text.toLowerCase() !== phrase.words[k]) {
        ok = false;
        break;
      }
    }
    if (ok) {
      return {
        value: phrase.value,
        raw: rawSlice(body, t0, toks[startIdx + phrase.words.length - 1]),
        nextIdx: startIdx + phrase.words.length,
      };
    }
  }
  return null;
}

interface ParsedErRelSpec {
  raw: string;
  leftCard: string;
  identifying: boolean;
  rightCard: string;
  nextIdx: number;
}

function parseErRelSpec(
  toks: readonly Token[],
  startIdx: number,
  body: string,
): ParsedErRelSpec | null {
  const first = toks[startIdx];
  if (!first) return null;

  // Symbolic arrow token from `@mallard/spec` `lex()`, e.g., `||--o{`, `}|..|{`, `||--o|`
  if (first.kind === 'arrow') {
    const text = first.text;
    const m = /^([|o}]{1,2})(--|\.\.)([|o{]{1,2})$/.exec(text);
    if (m) {
      const left = VALID_LEFT_CARD.get(m[1]);
      const right = VALID_LEFT_CARD.get(m[3]);
      if (left && right) {
        return {
          raw: text,
          leftCard: left,
          identifying: m[2] === '--',
          rightCard: right,
          nextIdx: startIdx + 1,
        };
      }
    }
  }

  // Verbose cardinality + `to` / `optionally to` / `--` / `..` + cardinality
  const left = matchWordCardinality(toks, startIdx, body);
  if (!left) return null;
  let i = left.nextIdx;
  let identifying = true;
  if (toks[i]?.text === 'to') {
    identifying = true;
    i++;
  } else if (toks[i]?.text === 'optionally' && toks[i + 1]?.text === 'to') {
    identifying = false;
    i += 2;
  } else if (toks[i]?.text === '--' || (toks[i]?.text === '-' && toks[i + 1]?.text === '-' && isAdjacent(toks[i], toks[i + 1]))) {
    identifying = true;
    i += toks[i].text === '--' ? 1 : 2;
  } else if (toks[i]?.text === '.' && toks[i + 1]?.text === '.' && isAdjacent(toks[i], toks[i + 1])) {
    identifying = false;
    i += 2;
  } else {
    return null;
  }

  const right = matchWordCardinality(toks, i, body);
  if (!right) return null;
  return {
    raw: rawSlice(body, first, toks[right.nextIdx - 1]),
    leftCard: left.value,
    identifying,
    rightCard: right.value,
    nextIdx: right.nextIdx,
  };
}

function parseErAttributeLine(
  toks: readonly Token[],
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): ErAttributeSpec | null {
  if (toks.length < 2) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid ER attribute line (expected type and name)', lineOffset));
    return null;
  }
  let pos = 0;
  // Type can be `string`, `string[]`, `string(99)`, `List~int~`
  const typeStart = toks[pos];
  pos++;
  while (pos < toks.length && isAdjacent(toks[pos - 1], toks[pos])) {
    if (toks[pos].text === '(') {
      while (pos < toks.length && toks[pos].text !== ')') pos++;
      if (pos < toks.length) pos++;
    } else if (toks[pos].text === '[') {
      while (pos < toks.length && toks[pos].text !== ']') pos++;
      if (pos < toks.length) pos++;
    } else if (toks[pos].text === '~') {
      pos++;
      while (pos < toks.length && toks[pos].text !== '~') pos++;
      if (pos < toks.length) pos++;
    } else {
      break;
    }
  }
  const attrType = rawSlice(body, typeStart, toks[pos - 1]);
  if (pos >= toks.length) {
    diagnostics.push(makeError(typeStart.span.start.line, typeStart.span.start.column, 'Missing attribute name', lineOffset));
    return null;
  }
  const nameStart = toks[pos];
  pos++;
  while (pos < toks.length && isAdjacent(toks[pos - 1], toks[pos]) && isErIdPart(toks[pos], toks[pos - 1], toks[pos + 1])) {
    pos++;
  }
  const attrName = rawSlice(body, nameStart, toks[pos - 1]);
  const keys: string[] = [];
  let comment: string | undefined;

  while (pos < toks.length) {
    const t = toks[pos];
    if (t.text === 'PK' || t.text === 'FK' || t.text === 'UK') {
      keys.push(t.text);
      pos++;
      if (toks[pos]?.text === ',') pos++;
    } else if (t.kind === 'string') {
      comment = t.value ?? t.text.slice(1, -1);
      pos++;
    } else {
      diagnostics.push(makeError(t.span.start.line, t.span.start.column, `Unexpected token '${t.text}' in ER attribute`, lineOffset));
      break;
    }
  }
  return { type: attrType, name: attrName, keys, ...(comment !== undefined ? { comment } : {}) };
}

/** Parse Mermaid `erDiagram` into structured IR. */
export function parseEr(source: string, pre?: PreprocessedSource): GraphFamilyParseResult {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, tokens } = p;
  const logicalLines = collectLogicalStatements(tokens, body, false);
  const commentCursor = { index: 0 };

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty erDiagram', bodyLineOffset));
    return { ir: buildEmptyIr('er', 'erDiagram', envelope), diagnostics };
  }

  let lineIdx = 0;
  const hdr = logicalLines[lineIdx];
  const leadingStatements: GenericStatementAST[] = [];
  flushCommentsUpTo(comments, commentCursor, hdr.startLine - 1, leadingStatements);
  lineIdx++;

  if (hdr.tokens.length !== 1 || hdr.tokens[0].text !== 'erDiagram') {
    diagnostics.push(makeError(hdr.tokens[0]?.span.start.line ?? 1, hdr.tokens[0]?.span.start.column ?? 1, 'Invalid erDiagram header', bodyLineOffset));
  }

  const ir = buildEmptyIr('er', 'erDiagram', envelope);
  ir.classDefs = [];
  ir.styles = [];
  ir.meta = {};

  const headerInline = takeInlineComment(comments, commentCursor, hdr.endLine);
  if (headerInline) ir.meta.headerComment = headerInline;
  if (leadingStatements.length > 0) {
    for (const ls of leadingStatements) ls.data.beforeHeader = true;
    ir.statements.push(...leadingStatements);
  }

  const nodeMap = new Map<string, GraphNodeIR>();
  let currentEntityBlock: { entity: ErEntityName; node: GraphNodeIR; attrs: ErAttributeSpec[]; stmts: GenericStatementAST[] } | null = null;
  let edgeSeq = 0;

  const registerEntity = (ent: ErEntityName, span?: Token['span']): GraphNodeIR => {
    const node = ensureNode(ir.nodes, nodeMap, ent.id, span ? shiftSpan(span, bodyLineOffset) : undefined);
    if (ent.alias !== undefined) {
      node.label = ent.alias;
      node.attrs = { ...(node.attrs ?? {}), alias: ent.alias };
    }
    for (const c of ent.inlineClasses) addNodeClass(node, c);
    return node;
  };

  while (lineIdx < logicalLines.length) {
    const line = logicalLines[lineIdx];
    const targetStmts = currentEntityBlock ? currentEntityBlock.stmts : ir.statements;
    flushCommentsUpTo(comments, commentCursor, line.startLine - 1, targetStmts);

    const toks = line.tokens;
    const head = toks[0]?.text;
    const inline = takeInlineComment(comments, commentCursor, line.endLine);

    if (currentEntityBlock) {
      if (head === '}' && toks.length === 1) {
        currentEntityBlock = null;
        lineIdx++;
        continue;
      }
      const attr = parseErAttributeLine(toks, body, bodyLineOffset, diagnostics);
      if (attr) {
        currentEntityBlock.attrs.push(attr);
        const nodeAttrs = (currentEntityBlock.node.attrs ??= {});
        const list = (Array.isArray(nodeAttrs.attributes) ? nodeAttrs.attributes : []) as ErAttributeSpec[];
        list.push(attr);
        nodeAttrs.attributes = list;
      }
      lineIdx++;
      continue;
    }

    const accConsumed = tryParseAccOrTitle(logicalLines, lineIdx, body, bodyLineOffset, ir, diagnostics, ir.statements, true);
    if (accConsumed > 0) {
      const accInline = takeInlineComment(comments, commentCursor, line.endLine);
      if (accInline) ir.statements[ir.statements.length - 1].inlineComment = accInline;
      lineIdx += accConsumed;
      continue;
    }

    const dir = tryParseDirection(toks, bodyLineOffset, diagnostics);
    if (dir) {
      ir.direction = dir.direction;
      ir.statements.push({ kind: 'direction', ...(inline ? { inlineComment: inline } : {}), data: dir });
      lineIdx++;
      continue;
    }

    const sharedStyle = tryParseSharedStyleStmt(toks, body, bodyLineOffset, diagnostics);
    if (sharedStyle) {
      if (sharedStyle.kind === 'classDef') ir.classDefs!.push(sharedStyle.decl);
      else if (sharedStyle.kind === 'style') ir.styles!.push(sharedStyle.decl);
      else if (sharedStyle.kind === 'classAssign') {
        for (const t of sharedStyle.decl.targets) {
          const n = nodeMap.get(t);
          if (n) for (const cn of sharedStyle.decl.classNames) addNodeClass(n, cn);
        }
      }
      ir.statements.push({
        kind: sharedStyle.kind,
        ...(inline ? { inlineComment: inline } : {}),
        data: sharedStyle.decl as unknown as Record<string, unknown>,
      });
      lineIdx++;
      continue;
    }

    const lhs = parseErEntityRef(toks, 0, body, bodyLineOffset, true, diagnostics);
    if (!lhs) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, `Unrecognized ER statement '${toks[0].text}'`, bodyLineOffset));
      lineIdx++;
      continue;
    }

    // Check `{` entity block (`ENTITY {` or `p[Person] {`) or standalone entity (`"Unicode"`)
    if (lhs.nextIdx === toks.length) {
      registerEntity(lhs, { start: toks[0].span.start, end: toks[toks.length - 1].span.end });
      ir.statements.push({
        kind: 'erEntity',
        ...(inline ? { inlineComment: inline } : {}),
        data: { entity: lhs, hasBody: false, attributes: [] },
      });
      lineIdx++;
      continue;
    }

    if (lhs.nextIdx === toks.length - 1 && toks[lhs.nextIdx].text === '{') {
      const node = registerEntity(lhs, { start: toks[0].span.start, end: toks[toks.length - 1].span.end });
      const attrs: ErAttributeSpec[] = [];
      const innerComments: GenericStatementAST[] = [];
      ir.statements.push({
        kind: 'erEntity',
        ...(inline ? { inlineComment: inline } : {}),
        data: { entity: lhs, hasBody: true, attributes: attrs, innerComments },
      });
      currentEntityBlock = { entity: lhs, node, attrs, stmts: innerComments };
      lineIdx++;
      continue;
    }

    // Relationship: `<lhs> <relSpec> <rhs> : <role>`
    // Note: in mermaid ER, alias `[...]` is NOT permitted inline inside a relationship
    if (lhs.alias !== undefined) {
      diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Entity alias [...] cannot appear inside a relationship line', bodyLineOffset));
      lineIdx++;
      continue;
    }
    const rel = parseErRelSpec(toks, lhs.nextIdx, body);
    if (!rel) {
      diagnostics.push(makeError(toks[lhs.nextIdx].span.start.line, toks[lhs.nextIdx].span.start.column, 'Invalid ER relationship cardinality/connector', bodyLineOffset));
      lineIdx++;
      continue;
    }
    const rhs = parseErEntityRef(toks, rel.nextIdx, body, bodyLineOffset, false, diagnostics);
    if (!rhs) {
      diagnostics.push(makeError(toks[lhs.nextIdx].span.start.line, toks[lhs.nextIdx].span.start.column, 'Missing target entity in ER relationship', bodyLineOffset));
      lineIdx++;
      continue;
    }
    let pos = rhs.nextIdx;
    let role = '';
    let roleQuoted = false;
    if (toks[pos]?.text === ':') {
      pos++;
      if (pos < toks.length) {
        if (pos === toks.length - 1 && toks[pos].kind === 'string') {
          role = toks[pos].value ?? toks[pos].text.slice(1, -1);
          roleQuoted = true;
        } else {
          role = rawSlice(body, toks[pos], toks[toks.length - 1]).trim();
        }
        pos = toks.length;
      }
    } else {
      diagnostics.push(makeError(toks[pos]?.span.start.line ?? line.startLine, toks[pos]?.span.start.column ?? 1, "Expected ':' and relationship label", bodyLineOffset));
      lineIdx++;
      continue;
    }

    registerEntity(lhs, { start: toks[0].span.start, end: toks[lhs.nextIdx - 1].span.end });
    registerEntity(rhs);
    const edge: GraphEdgeIR = {
      id: `e${++edgeSeq}`,
      from: lhs.id,
      to: rhs.id,
      weight: 1,
      label: role,
      stroke: rel.identifying ? 'normal' : 'dotted',
      attrs: {
        leftCardinality: rel.leftCard,
        rightCardinality: rel.rightCard,
        identifying: rel.identifying,
      },
      span: shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset),
    };
    addEdgeToIr(ir.edges, edge);
    ir.statements.push({
      kind: 'erRelation',
      ...(inline ? { inlineComment: inline } : {}),
      data: { lhs, rel, rhs, role, roleQuoted },
    });
    lineIdx++;
  }

  if (currentEntityBlock) {
    diagnostics.push(makeError(hdr.startLine, 1, `Unclosed ER entity block '${currentEntityBlock.entity.id}'`, bodyLineOffset));
  }

  flushCommentsUpTo(comments, commentCursor, Number.MAX_SAFE_INTEGER, ir.statements);
  return { ir, diagnostics };
}

function formatErEntityName(
  ent: ErEntityName,
  nodeMap: ReadonlyMap<string, GraphNodeIR>,
  includeAlias: boolean,
): string {
  const node = nodeMap.get(ent.id);
  const namePart = ent.quoted ? JSON.stringify(ent.id) : ent.id;
  const aliasVal = includeAlias ? ((node?.attrs?.alias as string | undefined) ?? ent.alias) : undefined;
  const aliasPart = aliasVal !== undefined
    ? `[${ent.aliasQuoted || /[\s"[\]{}]/.test(aliasVal) ? JSON.stringify(aliasVal) : aliasVal}]`
    : '';
  const clsPart = ent.inlineClasses.length > 0 ? ent.inlineClasses.map((c) => `:::${c}`).join('') : '';
  return `${namePart}${aliasPart}${clsPart}`;
}

function formatErAttribute(attr: ErAttributeSpec): string {
  const keys = attr.keys.length > 0 ? ` ${attr.keys.join(', ')}` : '';
  const comment = attr.comment !== undefined ? ` ${JSON.stringify(attr.comment)}` : '';
  return `${attr.type} ${attr.name}${keys}${comment}`;
}

function serializeErStmt(stmt: GenericStatementAST, indent: string, nodeMap: ReadonlyMap<string, GraphNodeIR>): string[] {
  const shared = serializeSharedStatement(stmt, indent);
  if (shared !== null) return shared;
  const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
  switch (stmt.kind) {
    case 'erEntity': {
      const d = stmt.data as {
        entity: ErEntityName;
        hasBody: boolean;
        attributes: ErAttributeSpec[];
        innerComments?: GenericStatementAST[];
      };
      const hdr = `${indent}${formatErEntityName(d.entity, nodeMap, true)}`;
      if (!d.hasBody) return [`${hdr}${tail}`];
      const lines = [`${hdr} {${tail}`];
      for (const c of d.innerComments ?? []) {
        lines.push(...serializeErStmt(c, `${indent}  `, nodeMap));
      }
      for (const a of d.attributes) {
        lines.push(`${indent}  ${formatErAttribute(a)}`);
      }
      lines.push(`${indent}}`);
      return lines;
    }
    case 'erRelation': {
      const d = stmt.data as {
        lhs: ErEntityName;
        rel: ParsedErRelSpec;
        rhs: ErEntityName;
        role: string;
        roleQuoted: boolean;
      };
      const roleStr = d.roleQuoted || /[^A-Za-z0-9_-]/.test(d.role) && !/^[A-Za-z0-9 _-]+$/.test(d.role)
        ? JSON.stringify(d.role)
        : d.roleQuoted
          ? JSON.stringify(d.role)
          : d.role;
      return [`${indent}${formatErEntityName(d.lhs, nodeMap, false)} ${d.rel.raw} ${formatErEntityName(d.rhs, nodeMap, false)} : ${roleStr}${tail}`];
    }
    default:
      return [];
  }
}

/** Serialize ER Diagram IR (`er`) back to Mermaid source. */
export function serializeEr(ir: GraphFamilyIR): string {
  const nodeMap = new Map<string, GraphNodeIR>(ir.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  const beforeHeader = ir.statements.filter((s) => Boolean(s.data?.beforeHeader));
  const bodyStmts = ir.statements.filter((s) => !s.data?.beforeHeader);

  for (const s of beforeHeader) out.push(...serializeErStmt(s, '', nodeMap));
  const headerComment = ir.meta?.headerComment ? ` ${String(ir.meta.headerComment)}` : '';
  out.push(`${ir.keyword}${headerComment}`);
  for (const s of bodyStmts) out.push(...serializeErStmt(s, '  ', nodeMap));
  return serializeWithEnvelope(ir, out);
}
