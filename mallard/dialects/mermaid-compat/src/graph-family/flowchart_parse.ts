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
  shiftSpan,
  splitStyleList,
  takeInlineComment,
  tryParseAccOrTitle,
  tryParseDirection,
  tryParseSharedStyleStmt,
} from './shared.ts';
import type { PreprocessedSource } from './shared.ts';
import {
  isArrowTokenStart,
  parseEdgeOp,
  parseMetaProps,
  parseNodeTerm,
} from './flowchart_terms.ts';
import type { EdgeOpAst, NodeTermAst } from './flowchart_terms.ts';
import type {
  ClickDecl,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyIR,
  GraphFamilyParseResult,
  GraphNodeIR,
  LinkStyleDecl,
  SubgraphIR,
} from './types.ts';

const VALID_HEADER_DIRS = new Set(['TB', 'TD', 'BT', 'RL', 'LR', 'BR']);

function applyNodeTerm(
  term: NodeTermAst,
  spanStart: Token,
  spanEnd: Token,
  lineOffset: number,
  ir: GraphFamilyIR,
  nodeMap: Map<string, GraphNodeIR>,
  currentSubgraph: SubgraphIR | undefined,
  subgraphMap: Map<string, SubgraphIR>,
): GraphNodeIR {
  const node = ensureNode(ir.nodes, nodeMap, term.id, shiftSpan({ start: spanStart.span.start, end: spanEnd.span.end }, lineOffset));
  if (term.label !== undefined) node.label = term.label;
  if (term.shape !== undefined) node.shape = term.shape;
  if (term.labelType !== undefined) node.labelType = term.labelType;
  if (term.inlineClasses) for (const c of term.inlineClasses) addNodeClass(node, c);
  if (term.metaProps) node.attrs = { ...(node.attrs ?? {}), ...term.metaProps };
  if (currentSubgraph && !subgraphMap.has(term.id)) {
    if (node.parentSubgraphId && node.parentSubgraphId !== currentSubgraph.id) {
      const prevSg = subgraphMap.get(node.parentSubgraphId);
      if (prevSg) prevSg.nodeIds = prevSg.nodeIds.filter((id) => id !== term.id);
    }
    node.parentSubgraphId = currentSubgraph.id;
    if (!currentSubgraph.nodeIds.includes(term.id)) currentSubgraph.nodeIds.push(term.id);
  }
  return node;
}

/** Parse Mermaid `graph` / `flowchart` / `flowchart-elk` into structured IR. */
export function parseFlowchart(source: string, pre?: PreprocessedSource): GraphFamilyParseResult {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, tokens } = p;
  const logicalLines = collectLogicalStatements(tokens, body, true);
  const commentCursor = { index: 0 };

  let lineIdx = 0;
  let keyword = 'flowchart';
  let headerDirection: string | undefined;
  const leadingStatements: GenericStatementAST[] = [];

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty flowchart diagram', bodyLineOffset));
    return { ir: buildEmptyIr('flowchart-v2', 'flowchart', envelope), diagnostics };
  }

  const hdr = logicalLines[lineIdx];
  flushCommentsUpTo(comments, commentCursor, hdr.startLine - 1, leadingStatements);
  lineIdx++;

  const hToks = hdr.tokens;
  const firstWord = hToks[0]?.text;
  let kwEndIdx = 1;
  if (firstWord === 'flowchart' && hToks[1]?.text === '-' && hToks[2]?.text === 'elk' && isAdjacent(hToks[0], hToks[1]) && isAdjacent(hToks[1], hToks[2])) {
    keyword = 'flowchart-elk';
    kwEndIdx = 3;
  } else if (firstWord === 'graph' || firstWord === 'flowchart') {
    if (hToks[1] && isAdjacent(hToks[0], hToks[1])) {
      diagnostics.push(makeError(hToks[0].span.start.line, hToks[0].span.start.column, `Invalid flowchart keyword '${rawSlice(body, hToks[0], hToks[1])}'`, bodyLineOffset));
    }
    keyword = firstWord;
  } else {
    diagnostics.push(makeError(hToks[0]?.span.start.line ?? 1, hToks[0]?.span.start.column ?? 1, `Invalid flowchart header '${firstWord ?? ''}'`, bodyLineOffset));
  }

  if (hToks.length > kwEndIdx) {
    const dirTok = hToks[kwEndIdx];
    if (hToks.length === kwEndIdx + 1 && VALID_HEADER_DIRS.has(dirTok.text)) {
      headerDirection = dirTok.text;
    } else {
      diagnostics.push(makeError(dirTok.span.start.line, dirTok.span.start.column, `Invalid flowchart direction or unexpected token '${dirTok.text}'`, bodyLineOffset));
    }
  }

  const familyId = keyword === 'graph' ? 'flowchart' : 'flowchart-v2';
  const ir = buildEmptyIr(familyId, keyword, envelope);
  ir.direction = headerDirection;
  ir.meta = { ...(headerDirection ? { headerDirection } : {}) };
  ir.classDefs = [];
  ir.styles = [];
  ir.linkStyles = [];
  ir.clicks = [];
  const headerInline = takeInlineComment(comments, commentCursor, hdr.endLine);
  if (headerInline) ir.meta.headerComment = headerInline;

  const nodeMap = new Map<string, GraphNodeIR>();
  const subgraphMap = new Map<string, SubgraphIR>();
  const edgeById = new Map<string, GraphEdgeIR>();
  const subgraphStack: Array<{ sg: SubgraphIR; stmts: GenericStatementAST[] }> = [];
  let anonSubgraphSeq = 0;
  let autoEdgeSeq = 0;

  if (leadingStatements.length > 0) {
    for (const ls of leadingStatements) ls.data.beforeHeader = true;
    ir.statements.push(...leadingStatements);
  }

  const currentStmts = (): GenericStatementAST[] =>
    subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1].stmts : ir.statements;
  const currentSubgraph = (): SubgraphIR | undefined =>
    subgraphStack.length > 0 ? subgraphStack[subgraphStack.length - 1].sg : undefined;

  while (lineIdx < logicalLines.length) {
    const line = logicalLines[lineIdx];
    flushCommentsUpTo(comments, commentCursor, line.startLine - 1, currentStmts());

    const accConsumed = tryParseAccOrTitle(logicalLines, lineIdx, body, bodyLineOffset, ir, diagnostics, currentStmts(), false);
    if (accConsumed > 0) {
      const accInline = takeInlineComment(comments, commentCursor, line.endLine);
      if (accInline) currentStmts()[currentStmts().length - 1].inlineComment = accInline;
      lineIdx += accConsumed;
      continue;
    }

    const toks = line.tokens;
    const head = toks[0]?.text;
    const inline = takeInlineComment(comments, commentCursor, line.endLine);

    if (head === 'subgraph') {
      const sg = parseSubgraphHeader(toks, body, bodyLineOffset, ++anonSubgraphSeq, diagnostics);
      sg.parentId = currentSubgraph()?.id;
      if (currentSubgraph()) currentSubgraph()!.childSubgraphIds.push(sg.id);
      subgraphMap.set(sg.id, sg);
      ir.subgraphs.push(sg);
      const innerStmts: GenericStatementAST[] = [];
      currentStmts().push({ kind: 'flowchartSubgraph', ...(inline ? { inlineComment: inline } : {}), data: { subgraph: sg, statements: innerStmts } });
      subgraphStack.push({ sg, stmts: innerStmts });
      lineIdx++;
      continue;
    }

    if (head === 'end' && toks.length === 1) {
      if (subgraphStack.length === 0) {
        diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, "Unexpected 'end' outside subgraph", bodyLineOffset));
      } else {
        subgraphStack.pop();
      }
      lineIdx++;
      continue;
    }

    const dir = tryParseDirection(toks, bodyLineOffset, diagnostics);
    if (dir) {
      if (currentSubgraph()) currentSubgraph()!.direction = dir.direction;
      else ir.direction = dir.direction;
      currentStmts().push({ kind: 'direction', ...(inline ? { inlineComment: inline } : {}), data: dir });
      lineIdx++;
      continue;
    }

    const sharedStyle = tryParseSharedStyleStmt(toks, body, bodyLineOffset, diagnostics);
    if (sharedStyle) {
      if (sharedStyle.kind === 'classDef') ir.classDefs!.push(sharedStyle.decl);
      else if (sharedStyle.kind === 'style') {
        ir.styles!.push(sharedStyle.decl);
        for (const t of sharedStyle.decl.targets) {
          const n = nodeMap.get(t);
          if (n) n.styles = [...(n.styles ?? []), ...sharedStyle.decl.styles];
        }
      } else if (sharedStyle.kind === 'classAssign') {
        for (const t of sharedStyle.decl.targets) {
          const n = nodeMap.get(t);
          if (n) for (const cn of sharedStyle.decl.classNames) addNodeClass(n, cn);
        }
      }
      currentStmts().push({ kind: sharedStyle.kind, ...(inline ? { inlineComment: inline } : {}), data: sharedStyle.decl as unknown as Record<string, unknown> });
      lineIdx++;
      continue;
    }

    if (head === 'linkStyle') {
      const ls = parseLinkStyle(toks, body, bodyLineOffset, ir.edges.length, diagnostics);
      if (ls) {
        ir.linkStyles!.push(ls);
        currentStmts().push({ kind: 'linkStyle', ...(inline ? { inlineComment: inline } : {}), data: ls as unknown as Record<string, unknown> });
      }
      lineIdx++;
      continue;
    }

    if (head === 'click') {
      const ck = parseClick(toks, body, bodyLineOffset, diagnostics);
      if (ck) {
        ir.clicks!.push(ck);
        currentStmts().push({ kind: 'click', ...(inline ? { inlineComment: inline } : {}), data: ck as unknown as Record<string, unknown> });
      }
      lineIdx++;
      continue;
    }

    if (
      toks.length >= 4 &&
      toks[0].kind === 'word' && toks[1].text === '@' && toks[2].text === '{' &&
      isAdjacent(toks[0], toks[1]) && isAdjacent(toks[1], toks[2]) &&
      edgeById.has(toks[0].text)
    ) {
      const closeTok = toks[toks.length - 1];
      const rawInner = body.slice(toks[2].span.end.offset, closeTok.span.start.offset);
      const meta = parseMetaProps(rawInner, toks[0].span.start.line, toks[0].span.start.column, bodyLineOffset, diagnostics);
      const edge = edgeById.get(toks[0].text)!;
      edge.meta = { ...(edge.meta ?? {}), ...meta };
      edge.attrs = { ...(edge.attrs ?? {}), ...meta };
      currentStmts().push({ kind: 'edgeMeta', ...(inline ? { inlineComment: inline } : {}), data: { edgeId: toks[0].text, rawInner, meta } });
      lineIdx++;
      continue;
    }

    parseChainLine(toks, body, bodyLineOffset, ir, nodeMap, edgeById, currentSubgraph(), subgraphMap, () => `e_auto_${++autoEdgeSeq}`, currentStmts(), inline, diagnostics);
    lineIdx++;
  }

  if (subgraphStack.length > 0) {
    const unclosed = subgraphStack[subgraphStack.length - 1].sg;
    diagnostics.push(makeError(unclosed.span?.start.line ?? 1, unclosed.span?.start.column ?? 1, `Unclosed subgraph '${unclosed.id}'`, 0));
  }

  flushCommentsUpTo(comments, commentCursor, Number.MAX_SAFE_INTEGER, ir.statements);
  return { ir, diagnostics };
}

function parseSubgraphHeader(
  toks: readonly Token[],
  body: string,
  lineOffset: number,
  seq: number,
  diagnostics: Diagnostic[],
): SubgraphIR {
  const span = shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, lineOffset);
  if (toks.length === 1) return { id: `subGraph${seq}`, nodeIds: [], childSubgraphIds: [], kind: 'subgraph', span };
  const rest = toks.slice(1);
  if (rest.length === 1 && rest[0].kind === 'string') {
    const title = rest[0].value ?? rest[0].text.slice(1, -1);
    return { id: `subGraph${seq}`, title, titleQuoted: true, nodeIds: [], childSubgraphIds: [], kind: 'subgraph', span };
  }
  const openBracketIdx = rest.findIndex((t) => t.text === '[');
  if (openBracketIdx !== -1 && rest[rest.length - 1]?.text === ']') {
    const id = openBracketIdx > 0 ? rawSlice(body, rest[0], rest[openBracketIdx - 1]).trim() : `subGraph${seq}`;
    const inner = rest.slice(openBracketIdx + 1, rest.length - 1);
    const title =
      inner.length === 1 && (inner[0].kind === 'string' || inner[0].kind === 'markdownString')
        ? (inner[0].value ?? inner[0].text)
        : body.slice(rest[openBracketIdx].span.end.offset, rest[rest.length - 1].span.start.offset).trim();
    return { id, title, titleQuoted: inner.length === 1 && inner[0].kind === 'string', nodeIds: [], childSubgraphIds: [], kind: 'subgraph', span };
  }
  if (openBracketIdx !== -1) {
    diagnostics.push(makeError(rest[openBracketIdx].span.start.line, rest[openBracketIdx].span.start.column, 'Malformed subgraph title bracket', lineOffset));
  }
  const id = rawSlice(body, rest[0], rest[rest.length - 1]).trim();
  return { id, nodeIds: [], childSubgraphIds: [], kind: 'subgraph', span };
}

function parseLinkStyle(
  toks: readonly Token[],
  body: string,
  lineOffset: number,
  edgeCount: number,
  diagnostics: Diagnostic[],
): LinkStyleDecl | null {
  if (toks.length < 3) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Incomplete linkStyle statement', lineOffset));
    return null;
  }
  const targets: string[] = [];
  let pos = 1;
  if (toks[1].text === 'default') {
    targets.push('default');
    pos = 2;
  } else {
    while (pos < toks.length && toks[pos].kind === 'number') {
      const t = toks[pos];
      const idx = Number(t.text);
      if (!Number.isInteger(idx) || idx < 0 || idx >= edgeCount) {
        diagnostics.push(makeError(t.span.start.line, t.span.start.column, `linkStyle index ${t.text} out of bounds (have ${edgeCount} edges)`, lineOffset));
        return null;
      }
      targets.push(t.text);
      pos++;
      if (toks[pos]?.text === ',') pos++;
      else break;
    }
  }
  if (targets.length === 0 || pos >= toks.length) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid linkStyle targets or missing styles', lineOffset));
    return null;
  }
  let interpolate: string | undefined;
  if (toks[pos]?.text === 'interpolate' && pos + 1 < toks.length) {
    interpolate = toks[pos + 1].text;
    pos += 2;
  }
  if (pos >= toks.length) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Missing styles in linkStyle statement', lineOffset));
    return null;
  }
  const rawRest = rawSlice(body, toks[pos], toks[toks.length - 1]).replace(/;+$/, '').trim();
  return { targets, ...(interpolate ? { interpolate } : {}), styles: splitStyleList(rawRest) };
}

function parseClick(
  toks: readonly Token[],
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): ClickDecl | null {
  if (toks.length < 3) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Incomplete click statement', lineOffset));
    return null;
  }
  const target = toks[1].text;
  let pos = 2;
  let actionKind: ClickDecl['actionKind'] = 'url';
  if (toks[pos]?.text === 'href') {
    actionKind = 'href';
    pos++;
  } else if (toks[pos]?.text === 'call') {
    actionKind = 'call';
    pos++;
  }
  if (pos >= toks.length) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Missing click action target', lineOffset));
    return null;
  }
  let actionValue = '';
  if (toks[pos].kind === 'string') {
    actionValue = toks[pos].value ?? toks[pos].text.slice(1, -1);
    pos++;
  } else {
    const startTok = toks[pos];
    while (pos < toks.length && toks[pos].kind !== 'string' && !['_self', '_blank', '_parent', '_top'].includes(toks[pos].text)) pos++;
    actionValue = rawSlice(body, startTok, toks[pos - 1]);
  }
  let tooltip: string | undefined;
  if (toks[pos]?.kind === 'string') {
    tooltip = toks[pos].value ?? toks[pos].text.slice(1, -1);
    pos++;
  }
  const linkTarget = toks[pos] && ['_self', '_blank', '_parent', '_top'].includes(toks[pos].text) ? toks[pos].text : undefined;
  return { target, actionKind, actionValue, ...(tooltip !== undefined ? { tooltip } : {}), ...(linkTarget !== undefined ? { linkTarget } : {}) };
}

function parseChainLine(
  toks: readonly Token[],
  body: string,
  lineOffset: number,
  ir: GraphFamilyIR,
  nodeMap: Map<string, GraphNodeIR>,
  edgeById: Map<string, GraphEdgeIR>,
  currentSubgraph: SubgraphIR | undefined,
  subgraphMap: Map<string, SubgraphIR>,
  nextAutoEdgeId: () => string,
  outStmts: GenericStatementAST[],
  inlineComment: string | undefined,
  diagnostics: Diagnostic[],
): void {
  let pos = 0;
  const groups: NodeTermAst[][] = [];
  const ops: EdgeOpAst[] = [];
  const createdEdgeIds: string[][] = [];

  const parseGroup = (): NodeTermAst[] | null => {
    const group: NodeTermAst[] = [];
    const first = parseNodeTerm(toks, pos, body, lineOffset, diagnostics);
    if (!first) return null;
    applyNodeTerm(first.term, toks[pos], toks[first.nextIdx - 1], lineOffset, ir, nodeMap, currentSubgraph, subgraphMap);
    group.push(first.term);
    pos = first.nextIdx;
    while (toks[pos]?.text === '&') {
      pos++;
      const nxtStart = pos;
      const nxt = parseNodeTerm(toks, pos, body, lineOffset, diagnostics);
      if (!nxt) {
        diagnostics.push(makeError(toks[pos - 1].span.start.line, toks[pos - 1].span.start.column, "Expected node after '&'", lineOffset));
        return group;
      }
      applyNodeTerm(nxt.term, toks[nxtStart], toks[nxt.nextIdx - 1], lineOffset, ir, nodeMap, currentSubgraph, subgraphMap);
      group.push(nxt.term);
      pos = nxt.nextIdx;
    }
    return group;
  };

  const firstGroup = parseGroup();
  if (!firstGroup) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, `Unexpected token '${toks[0].text}'`, lineOffset));
    return;
  }
  groups.push(firstGroup);

  while (pos < toks.length) {
    if (!isArrowTokenStart(toks, pos)) {
      diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in flowchart statement`, lineOffset));
      break;
    }
    const opStart = pos;
    const opRes = parseEdgeOp(toks, pos, body, lineOffset, diagnostics);
    if (!opRes) {
      diagnostics.push(makeError(toks[opStart].span.start.line, toks[opStart].span.start.column, 'Invalid edge operator', lineOffset));
      break;
    }
    pos = opRes.nextIdx;
    const rhsStart = pos;
    const rhs = parseGroup();
    if (!rhs) {
      diagnostics.push(makeError(toks[opStart].span.start.line, toks[opStart].span.start.column, 'Missing target node after arrow', lineOffset));
      break;
    }
    const lhs = groups[groups.length - 1];
    const idsForStep: string[] = [];
    const span = shiftSpan({ start: toks[opStart].span.start, end: toks[pos - 1].span.end }, lineOffset);
    for (const src of lhs) {
      for (const dst of rhs) {
        const eid = opRes.op.edgeId && lhs.length === 1 && rhs.length === 1 ? opRes.op.edgeId : nextAutoEdgeId();
        const edge: GraphEdgeIR = {
          id: eid, from: src.id, to: dst.id, weight: 1,
          ...(opRes.op.label !== undefined ? { label: opRes.op.label } : {}),
          arrow: opRes.op.arrow, stroke: opRes.op.stroke, bidirectional: opRes.op.bidirectional,
          attrs: { arrow: opRes.op.arrow, stroke: opRes.op.stroke, userDefinedId: Boolean(opRes.op.edgeId) },
          span,
        };
        addEdgeToIr(ir.edges, edge);
        if (opRes.op.edgeId) edgeById.set(eid, edge);
        idsForStep.push(eid);
      }
    }
    ops.push(opRes.op);
    groups.push(rhs);
    createdEdgeIds.push(idsForStep);
    if (pos === rhsStart) break;
  }

  outStmts.push({ kind: 'flowchartChain', ...(inlineComment ? { inlineComment } : {}), data: { groups, ops, edgeIds: createdEdgeIds } });
}
