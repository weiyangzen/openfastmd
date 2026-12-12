import { createDiagnostic } from '@mallard/spec';
import type { Diagnostic, SourceSpan, Token } from '@mallard/spec';
import { validate as coreValidate } from '@mallard/core';
import type {
  HyperedgeSpec,
  HypergraphMode,
  NodeSpec,
} from '@mallard/core';
import {
  collectLogicalLines,
  dedupDiagnostics,
  deepEqual,
  findClosingDelimiter,
  formatAttrBlock,
  formatIdentifier,
  makeError,
  parseAttributeBlock,
  parseLabelToken,
  preprocessSource,
  readIdentifier,
  serializeWithEnvelope,
  shiftSpan,
  tryParseHeaderDirectiveLine,
  VALID_DIRECTIONS,
} from './shared.ts';
import type { HeaderDirectiveState, LogicalLine, PreprocessedSource } from './shared.ts';
import type {
  DagHypergraphParseResult,
  HyperedgeSnapshot,
  HypergraphDialectIR,
  HypergraphSnapshot,
  HypergraphSyntaxMeta,
} from './types.ts';

export const HYPERGRAPH_KEYWORDS: readonly string[] = Object.freeze([
  'hypergraph',
  'bipartite',
  'factorGraph',
]);

const VALID_HYPERGRAPH_MODES = new Set<HypergraphMode>([
  'undirected',
  'directed',
  'bipartite',
  'factorGraph',
]);
const VERTEX_DECL_KEYWORDS = new Set(['vertex', 'variable', 'factor', 'left', 'right', 'node']);
const DIRECTED_EDGE_ARROWS = new Set(['=>', '->', '-->']);

interface VertexRef {
  id: string;
  span: SourceSpan;
}

interface ParsedHyperedgeMeta {
  edge: HyperedgeSpec;
  refs: VertexRef[];
}

function defaultHypergraphModeForKeyword(kw: string): HypergraphMode {
  if (kw === 'bipartite') return 'bipartite';
  if (kw === 'factorGraph') return 'factorGraph';
  return 'undirected';
}

function parseHypergraphModeToken(raw: string): HypergraphMode | null {
  if (raw === 'factorgraph') return 'factorGraph';
  if (VALID_HYPERGRAPH_MODES.has(raw as HypergraphMode)) return raw as HypergraphMode;
  return null;
}

function normalizeVertex(v: string | NodeSpec): { id: string; label?: string; attrs?: Record<string, unknown> } {
  if (typeof v === 'string') return { id: v };
  return {
    id: v.id,
    ...(v.label !== undefined ? { label: v.label } : {}),
    ...(v.attrs !== undefined ? { attrs: { ...v.attrs } } : {}),
  };
}

function parseBraceVertexList(
  toks: readonly Token[],
  openIdx: number,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
): { refs: VertexRef[]; nextIdx: number } | null {
  if (toks[openIdx]?.kind !== 'punct' || toks[openIdx].text !== '{') return null;
  const closeIdx = findClosingDelimiter(toks, openIdx, '{', '}');
  if (closeIdx === -1) {
    return { refs: [], nextIdx: toks.length };
  }

  const refs: VertexRef[] = [];
  let pos = openIdx + 1;
  while (pos < closeIdx) {
    if (toks[pos].kind === 'punct' && toks[pos].text === ',') {
      pos++;
      continue;
    }
    const idRes = readIdentifier(toks, pos, body, true);
    if (!idRes || idRes.nextIdx > closeIdx) {
      diagnostics.push(
        makeError(
          toks[pos].span.start.line,
          toks[pos].span.start.column,
          `Expected vertex id inside '{ ... }', got '${toks[pos].text}'`,
          bodyLineOffset,
        ),
      );
      pos++;
      continue;
    }
    refs.push({
      id: idRes.id,
      span: shiftSpan(idRes.span, bodyLineOffset, bodyStartOffset),
    });
    pos = idRes.nextIdx;
    if (pos < closeIdx && toks[pos].kind === 'punct' && toks[pos].text === ',') {
      pos++;
    }
  }

  return { refs, nextIdx: closeIdx + 1 };
}

function parseVertexDeclaration(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  vertices: Array<string | NodeSpec>,
): void {
  const toks = line.tokens;
  const head = toks[0].text;
  const idRes = readIdentifier(toks, 1, body, true);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Expected vertex identifier after '${head}'`, bodyLineOffset),
    );
    return;
  }

  let pos = idRes.nextIdx;
  let label: string | undefined;
  const lbl = parseLabelToken(toks[pos]);
  if (lbl !== null) {
    label = lbl;
    pos++;
  }

  let attrs: Record<string, unknown> | undefined;
  if (head === 'variable') attrs = { kind: 'variable' };
  else if (head === 'factor') attrs = { kind: 'factor' };
  else if (head === 'left' || head === 'right') attrs = { side: head };

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingDelimiter(toks, pos, '[', ']');
    if (closeIdx !== -1) {
      const entries = parseAttributeBlock(
        body,
        toks[pos],
        toks[closeIdx],
        bodyLineOffset,
        bodyStartOffset,
        diagnostics,
      );
      attrs ??= {};
      for (const entry of entries) attrs[entry.key] = entry.value;
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in vertex '${idRes.id}'`, bodyLineOffset),
    );
  }

  const span = shiftSpan(
    { start: toks[0].span.start, end: toks[toks.length - 1].span.end },
    bodyLineOffset,
    bodyStartOffset,
  );
  vertices.push({
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    ...(attrs && Object.keys(attrs).length > 0 ? { attrs } : {}),
    span,
  });
}

function parseHyperedgeDeclaration(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  edgeList: ParsedHyperedgeMeta[],
): void {
  const toks = line.tokens;
  let pos = 1;
  let edgeId: string | undefined;

  if (
    pos < toks.length &&
    toks[pos].kind !== 'string' &&
    toks[pos].kind !== 'markdownString' &&
    !(toks[pos].kind === 'punct' && (toks[pos].text === '{' || toks[pos].text === '['))
  ) {
    const idRes = readIdentifier(toks, pos, body);
    if (idRes) {
      edgeId = idRes.id;
      pos = idRes.nextIdx;
    }
  }

  let label: string | undefined;
  const lbl = parseLabelToken(toks[pos]);
  if (lbl !== null) {
    label = lbl;
    pos++;
  }

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingDelimiter(toks, pos, '[', ']');
    if (closeIdx !== -1) {
      parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, bodyStartOffset, diagnostics);
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  const firstList = parseBraceVertexList(toks, pos, body, bodyLineOffset, bodyStartOffset, diagnostics);
  if (!firstList) {
    const errTok = toks[pos] ?? toks[toks.length - 1];
    diagnostics.push(
      makeError(errTok.span.start.line, errTok.span.start.column, `Expected '{ ... }' vertex set in hyperedge`, bodyLineOffset),
    );
    return;
  }
  pos = firstList.nextIdx;

  let directed = false;
  let secondList: { refs: VertexRef[]; nextIdx: number } | null = null;
  if (pos < toks.length && toks[pos].kind === 'arrow' && DIRECTED_EDGE_ARROWS.has(toks[pos].text)) {
    directed = true;
    const arrTok = toks[pos];
    pos++;
    secondList = parseBraceVertexList(toks, pos, body, bodyLineOffset, bodyStartOffset, diagnostics);
    if (!secondList) {
      const errTok = toks[pos] ?? arrTok;
      diagnostics.push(
        makeError(errTok.span.start.line, errTok.span.start.column, `Expected head '{ ... }' after '${arrTok.text}'`, bodyLineOffset),
      );
      return;
    }
    pos = secondList.nextIdx;
  }

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingDelimiter(toks, pos, '[', ']');
    if (closeIdx !== -1) {
      parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, bodyStartOffset, diagnostics);
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in hyperedge`, bodyLineOffset),
    );
  }

  const finalEdgeId = edgeId ?? `e${edgeList.length + 1}`;
  const span = shiftSpan(
    { start: toks[0].span.start, end: toks[toks.length - 1].span.end },
    bodyLineOffset,
    bodyStartOffset,
  );
  const refs = directed ? [...firstList.refs, ...(secondList?.refs ?? [])] : [...firstList.refs];
  const edge: HyperedgeSpec = directed
    ? {
        id: finalEdgeId,
        tail: firstList.refs.map((r) => r.id),
        head: (secondList?.refs ?? []).map((r) => r.id),
        ...(label !== undefined ? { label } : {}),
        span,
      }
    : {
        id: finalEdgeId,
        members: firstList.refs.map((r) => r.id),
        ...(label !== undefined ? { label } : {}),
        span,
      };

  edgeList.push({ edge, refs });
}

function findOddCycleEdgeSpan(
  vertices: readonly (string | NodeSpec)[],
  edges: readonly HyperedgeSpec[],
): SourceSpan | undefined {
  const vertexIds = new Set(vertices.map((v) => (typeof v === 'string' ? v : v.id)));
  const color = new Map<string, 0 | 1>();
  const adj = new Map<string, Array<{ to: string; span?: SourceSpan }>>();
  for (const id of vertexIds) adj.set(id, []);

  for (const e of edges) {
    const pairs: Array<[string, string]> = [];
    if ((e.tail?.length ?? 0) > 0 && (e.head?.length ?? 0) > 0) {
      for (const u of e.tail ?? []) {
        for (const v of e.head ?? []) pairs.push([u, v]);
      }
    } else {
      const ms = (e.members ?? []).filter((m) => vertexIds.has(m));
      for (let i = 0; i < ms.length; i++) {
        for (let j = i + 1; j < ms.length; j++) pairs.push([ms[i], ms[j]]);
      }
    }
    for (const [u, v] of pairs) {
      if (!vertexIds.has(u) || !vertexIds.has(v)) continue;
      adj.get(u)!.push({ to: v, span: e.span });
      adj.get(v)!.push({ to: u, span: e.span });
    }
  }

  for (const start of vertexIds) {
    if (color.has(start)) continue;
    color.set(start, 0);
    const q = [start];
    for (let head = 0; head < q.length; head++) {
      const u = q[head];
      const cu = color.get(u)!;
      for (const next of adj.get(u) ?? []) {
        if (!color.has(next.to)) {
          color.set(next.to, cu === 0 ? 1 : 0);
          q.push(next.to);
        } else if (color.get(next.to) === cu) {
          return next.span;
        }
      }
    }
  }
  return undefined;
}

function validateDeclaredSides(
  ir: HypergraphDialectIR,
  diagnostics: Diagnostic[],
): void {
  if (ir.mode !== 'bipartite') return;
  const sideOf = new Map<string, string>();
  for (const v of ir.vertices) {
    if (typeof v !== 'string' && typeof v.attrs?.side === 'string') {
      sideOf.set(v.id, v.attrs.side);
    }
  }
  if (sideOf.size === 0) return;

  for (const e of ir.edges) {
    const ms = e.members ?? [];
    for (let i = 0; i < ms.length; i++) {
      for (let j = i + 1; j < ms.length; j++) {
        const s1 = sideOf.get(ms[i]);
        const s2 = sideOf.get(ms[j]);
        if (s1 && s2 && s1 === s2) {
          const span = e.span ?? ir.span;
          diagnostics.push(
            createDiagnostic(
              'E_BIPARTITE_COLORING',
              'error',
              span?.start.line ?? 1,
              span?.start.column ?? 1,
              `hyperedge '${e.id}' joins vertices '${ms[i]}' and '${ms[j]}' on the same side '${s1}'`,
            ),
          );
          return;
        }
      }
    }
  }
}

function refineHypergraphDiagnostics(
  ir: HypergraphDialectIR,
  coreDiags: readonly Diagnostic[],
  edgeMetaList: readonly ParsedHyperedgeMeta[],
): Diagnostic[] {
  const vertexIds = new Set(ir.vertices.map((v) => (typeof v === 'string' ? v : v.id)));
  const unknownRefByEdgeLine = new Map<string, VertexRef>();
  for (const meta of edgeMetaList) {
    for (const ref of meta.refs) {
      if (!vertexIds.has(ref.id)) {
        unknownRefByEdgeLine.set(`${meta.edge.id}\0${ref.id}`, ref);
      }
    }
  }

  return coreDiags.map((d) => {
    if (d.code === 'E_HYPEREDGE_UNKNOWN_VERTEX') {
      const m = /hyperedge '([^']+)' references undeclared vertex '([^']+)'/.exec(d.message);
      if (m) {
        const ref = unknownRefByEdgeLine.get(`${m[1]}\0${m[2]}`);
        if (ref) {
          return { ...d, line: ref.span.start.line, column: ref.span.start.column };
        }
      }
    } else if (d.code === 'E_BIPARTITE_COLORING') {
      const edgeSpan = findOddCycleEdgeSpan(ir.vertices, ir.edges);
      if (edgeSpan) {
        return { ...d, line: edgeSpan.start.line, column: edgeSpan.start.column };
      }
    }
    return d;
  });
}

function buildHypergraphSnapshot(ir: HypergraphDialectIR): HypergraphSnapshot {
  return {
    mode: ir.mode,
    accTitle: ir.accTitle,
    accDescr: ir.accDescr,
    vertices: ir.vertices.map(normalizeVertex),
    edges: ir.edges.map((e): HyperedgeSnapshot => ({
      id: e.id,
      ...(e.members !== undefined ? { members: [...e.members] } : {}),
      ...(e.tail !== undefined ? { tail: [...e.tail] } : {}),
      ...(e.head !== undefined ? { head: [...e.head] } : {}),
      ...(e.label !== undefined ? { label: e.label } : {}),
    })),
  };
}

function hypergraphSnapshotMatches(ir: HypergraphDialectIR, snap: HypergraphSnapshot): boolean {
  return deepEqual(buildHypergraphSnapshot(ir), snap);
}

/** Parse a `hypergraph` (`bipartite`, `factorGraph`) diagram into a validated `HypergraphIR`. */
export function parseHypergraph(
  source: string,
  pre?: PreprocessedSource,
): DagHypergraphParseResult<HypergraphDialectIR> {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, bodyStartOffset, comments, diagnostics, envelope, eol, rawLines, tokens, trailingNewline } = p;
  const logicalLines = collectLogicalLines(tokens, comments, body);

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty hypergraph diagram', bodyLineOffset));
    const emptyIr: HypergraphDialectIR = {
      type: 'hypergraph',
      keyword: 'hypergraph',
      mode: 'undirected',
      vertices: [],
      edges: [],
      envelope,
    };
    return { ir: emptyIr, diagnostics: dedupDiagnostics(diagnostics) };
  }

  const hdr = logicalLines[0];
  const keyword = hdr.tokens[0].text;
  if (!HYPERGRAPH_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected hypergraph keyword, got '${keyword}'`, bodyLineOffset),
    );
  }

  let mode: HypergraphMode = defaultHypergraphModeForKeyword(keyword);
  let direction: string | undefined;
  const headerArgs: string[] = [];

  for (let i = 1; i < hdr.tokens.length; i++) {
    const t = hdr.tokens[i];
    const parsedMode = parseHypergraphModeToken(t.text);
    if (parsedMode) {
      mode = parsedMode;
      headerArgs.push(t.text);
    } else if (VALID_DIRECTIONS.has(t.text)) {
      direction = t.text;
      headerArgs.push(t.text);
    } else {
      diagnostics.push(
        makeError(t.span.start.line, t.span.start.column, `Unexpected token '${t.text}' in hypergraph header`, bodyLineOffset),
      );
    }
  }

  const headerState: HeaderDirectiveState = {
    accTitle: envelope.accTitle ?? undefined,
    accDescr: envelope.accDescr ?? undefined,
  };
  const vertices: Array<string | NodeSpec> = [];
  const edgeMetaList: ParsedHyperedgeMeta[] = [];
  let indentUnit = '  ';

  for (let i = 1; i < logicalLines.length; i++) {
    const line = logicalLines[i];
    if (line.indent.length > 0 && indentUnit === '  ' && line.indent.length <= 4) {
      indentUnit = line.indent;
    }
    const toks = line.tokens;
    const head = toks[0].text;

    if (tryParseHeaderDirectiveLine(line, body, bodyLineOffset, headerState, diagnostics)) {
      continue;
    }
    if (head === 'mode' && toks[1]?.text === ':') {
      const mVal = toks.length === 3 ? parseHypergraphModeToken(toks[2].text) : null;
      if (!mVal) {
        const errTok = toks[2] ?? toks[1];
        diagnostics.push(
          makeError(errTok.span.start.line, errTok.span.start.column, `Invalid hypergraph mode '${toks[2]?.text ?? ''}'`, bodyLineOffset),
        );
      } else {
        mode = mVal;
      }
      continue;
    }
    if (VERTEX_DECL_KEYWORDS.has(head)) {
      parseVertexDeclaration(line, body, bodyLineOffset, bodyStartOffset, diagnostics, vertices);
      continue;
    }
    if (head === 'hyperedge' || head === 'edge') {
      parseHyperedgeDeclaration(line, body, bodyLineOffset, bodyStartOffset, diagnostics, edgeMetaList);
      continue;
    }

    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Unrecognized hypergraph statement '${head}'`, bodyLineOffset),
    );
  }

  const irSpan = shiftSpan(
    { start: hdr.tokens[0].span.start, end: logicalLines[logicalLines.length - 1].tokens.at(-1)!.span.end },
    bodyLineOffset,
    bodyStartOffset,
  );

  const ir: HypergraphDialectIR = {
    type: 'hypergraph',
    keyword,
    mode,
    vertices,
    edges: edgeMetaList.map((m) => m.edge),
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    span: irSpan,
    envelope,
  };

  diagnostics.push(...refineHypergraphDiagnostics(ir, coreValidate(ir), edgeMetaList));
  validateDeclaredSides(ir, diagnostics);

  const meta: HypergraphSyntaxMeta = {
    ...(direction !== undefined ? { direction } : {}),
    ...(headerState.bodyDirection !== undefined ? { bodyDirection: headerState.bodyDirection } : {}),
    ...(headerArgs.length > 0 ? { headerArgs } : {}),
    eol,
    trailingNewline,
    indentUnit,
    rawLines,
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    snapshot: buildHypergraphSnapshot(ir),
  };
  ir.meta = meta;

  return { ir, diagnostics: dedupDiagnostics(diagnostics) };
}

function serializeCanonicalHypergraphBody(ir: HypergraphDialectIR, indent: string): string[] {
  const kw = ir.keyword && HYPERGRAPH_KEYWORDS.includes(ir.keyword) ? ir.keyword : 'hypergraph';
  const mode = ir.mode ?? defaultHypergraphModeForKeyword(kw);
  const dir = ir.meta?.direction;
  const lines: string[] = [];

  if (kw === 'hypergraph') {
    lines.push(`${kw} ${mode}${dir ? ` ${dir}` : ''}`);
  } else {
    lines.push(`${kw}${dir ? ` ${dir}` : ''}`);
    if (mode !== defaultHypergraphModeForKeyword(kw)) {
      lines.push(`${indent}mode: ${mode}`);
    }
  }

  if (ir.accTitle !== undefined) lines.push(`${indent}accTitle: ${ir.accTitle}`);
  if (ir.accDescr !== undefined) {
    if (ir.accDescr.includes('\n')) {
      lines.push(`${indent}accDescr {`);
      for (const l of ir.accDescr.split('\n')) lines.push(`${indent}${indent}${l}`);
      lines.push(`${indent}}`);
    } else {
      lines.push(`${indent}accDescr: ${ir.accDescr}`);
    }
  }

  for (const rawV of ir.vertices ?? []) {
    const v = normalizeVertex(rawV);
    const labelPart = v.label !== undefined ? ` ${JSON.stringify(v.label)}` : '';
    const attrPart = formatAttrBlock(v.attrs);
    lines.push(`${indent}vertex ${formatIdentifier(v.id)}${labelPart}${attrPart}`);
  }

  for (const e of ir.edges ?? []) {
    const labelPart = e.label !== undefined ? ` ${JSON.stringify(e.label)}` : '';
    const isDirected =
      mode === 'directed' ||
      (e.members === undefined && (e.tail !== undefined || e.head !== undefined));
    if (isDirected) {
      const tailStr = (e.tail ?? []).map(formatIdentifier).join(', ');
      const headStr = (e.head ?? []).map(formatIdentifier).join(', ');
      const tailBlock = tailStr ? `{ ${tailStr} }` : '{ }';
      const headBlock = headStr ? `{ ${headStr} }` : '{ }';
      lines.push(`${indent}hyperedge ${formatIdentifier(e.id)}${labelPart} ${tailBlock} => ${headBlock}`);
    } else {
      const memStr = (e.members ?? []).map(formatIdentifier).join(', ');
      const memBlock = memStr ? `{ ${memStr} }` : '{ }';
      lines.push(`${indent}hyperedge ${formatIdentifier(e.id)}${labelPart} ${memBlock}`);
    }
  }

  return lines;
}

/** Serialize any `HypergraphIR` or `HypergraphDialectIR` into lossless, byte-idempotent Mallard text. */
export function serializeHypergraph(ir: HypergraphDialectIR): string {
  const meta = ir.meta;
  const eol = meta?.eol ?? '\n';
  const trailingNewline = meta ? meta.trailingNewline : true;
  const kw = ir.keyword || 'hypergraph';

  const bodyLines =
    meta && hypergraphSnapshotMatches(ir, meta.snapshot)
      ? meta.rawLines
      : serializeCanonicalHypergraphBody(ir, meta?.indentUnit ?? '  ');

  return serializeWithEnvelope(ir.envelope, kw, bodyLines, eol, trailingNewline);
}
