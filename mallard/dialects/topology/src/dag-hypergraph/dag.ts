import type { Diagnostic, SourceSpan, Token } from '@mallard/spec';
import { validate as coreValidate } from '@mallard/core';
import type {
  DagIntervention,
  DagMode,
  EdgeSpec,
  NodeSpec,
} from '@mallard/core';
import { computeDagAnalysis } from './dag_analysis.ts';
import {
  collectLogicalLines,
  dedupDiagnostics,
  deepEqual,
  findClosingDelimiter,
  formatAttrBlock,
  formatIdentifier,
  formatScalarValue,
  makeError,
  parseAttributeBlock,
  parseLabelToken,
  parseScalarText,
  posAtBodyOffset,
  preprocessSource,
  rawSlice,
  readIdentifier,
  serializeWithEnvelope,
  shiftPos,
  shiftSpan,
  splitTopLevelCommas,
  tryParseHeaderDirectiveLine,
  VALID_DIRECTIONS,
} from './shared.ts';
import type { HeaderDirectiveState, LogicalLine, PreprocessedSource } from './shared.ts';
import type {
  DagDialectIR,
  DagHypergraphParseResult,
  DagSnapshot,
  DagSyntaxMeta,
} from './types.ts';

export const DAG_KEYWORDS: readonly string[] = Object.freeze([
  'dag',
  'poset',
  'causalDag',
  'hasse',
  'lattice',
]);

const VALID_DAG_MODES = new Set<DagMode>(['dependency', 'causal', 'hasse', 'lattice']);
const NODE_ROLE_MODIFIERS = new Set(['observed', 'latent', 'bottom', 'top', 'node']);
const DIRECTED_ARROWS = new Set(['-->', '->']);
const BIDIR_ARROWS = new Set(['<-->', '<->']);

function defaultDagModeForKeyword(kw: string): DagMode {
  if (kw === 'causalDag') return 'causal';
  if (kw === 'hasse') return 'hasse';
  if (kw === 'lattice') return 'lattice';
  return 'dependency';
}

function parseDagModeToken(raw: string): DagMode | null {
  if (raw === 'poset') return 'dependency';
  if (VALID_DAG_MODES.has(raw as DagMode)) return raw as DagMode;
  return null;
}

function hasArrowBeforeAttrs(toks: readonly Token[]): boolean {
  for (const t of toks) {
    if (t.kind === 'punct' && t.text === '[') break;
    if (t.kind === 'arrow') return true;
  }
  return false;
}

function canStartNodeId(tok: Token | undefined): boolean {
  return Boolean(tok && (tok.kind === 'word' || tok.kind === 'number'));
}

function mergeNodeAttrs(
  existing: Record<string, unknown> | undefined,
  added: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  if (!existing && !added) return undefined;
  return { ...(existing ?? {}), ...(added ?? {}) };
}

function upsertDagNode(
  nodes: NodeSpec[],
  nodeIndexById: Map<string, number>,
  spec: NodeSpec,
): void {
  const existingIdx = nodeIndexById.get(spec.id);
  if (existingIdx === undefined) {
    nodeIndexById.set(spec.id, nodes.length);
    nodes.push(spec);
    return;
  }
  const prev = nodes[existingIdx];
  const mergedAttrs = mergeNodeAttrs(prev.attrs, spec.attrs);
  nodes[existingIdx] = {
    ...prev,
    ...(spec.label !== undefined ? { label: spec.label } : {}),
    ...(mergedAttrs ? { attrs: mergedAttrs } : {}),
    span: spec.span ?? prev.span,
  };
}

function parseDoStatement(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  out: DagIntervention[],
): void {
  const toks = line.tokens;
  const closeIdx = findClosingDelimiter(toks, 1, '(', ')');
  if (closeIdx === -1) return;

  if (closeIdx + 1 < toks.length) {
    const extra = toks[closeIdx + 1];
    diagnostics.push(
      makeError(extra.span.start.line, extra.span.start.column, `Unexpected token '${extra.text}' after do(...)`, bodyLineOffset),
    );
  }

  const openTok = toks[1];
  const closeTok = toks[closeIdx];
  const inner = body.slice(openTok.span.end.offset, closeTok.span.start.offset);
  const segs = splitTopLevelCommas(inner);
  let count = 0;

  for (const seg of segs) {
    const rawSeg = inner.slice(seg.start, seg.end);
    const leadWs = rawSeg.length - rawSeg.trimStart().length;
    const trimmed = rawSeg.trim();
    if (!trimmed) continue;
    count++;

    const absStart = openTok.span.end.offset + seg.start + leadWs;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) {
      const p = posAtBodyOffset(body, absStart);
      diagnostics.push(makeError(p.line, p.column, `Expected 'var=value' in do(...)`, bodyLineOffset));
      continue;
    }

    const variable = trimmed.slice(0, eqIdx).trim();
    const rawVal = trimmed.slice(eqIdx + 1).trim();
    if (!variable || !rawVal) {
      const p = posAtBodyOffset(body, absStart);
      diagnostics.push(makeError(p.line, p.column, `Incomplete intervention assignment in do(...)`, bodyLineOffset));
      continue;
    }

    const span: SourceSpan = {
      start: shiftPos(posAtBodyOffset(body, absStart), bodyLineOffset, bodyStartOffset),
      end: shiftPos(posAtBodyOffset(body, absStart + trimmed.length), bodyLineOffset, bodyStartOffset),
    };
    out.push({ variable, value: parseScalarText(rawVal), span });
  }

  if (count === 0) {
    diagnostics.push(
      makeError(openTok.span.start.line, openTok.span.start.column, 'Empty do() intervention', bodyLineOffset),
    );
  }
}

function parseDagEdgeLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  edges: EdgeSpec[],
): void {
  const toks = line.tokens;
  const fromRes = readIdentifier(toks, 0, body);
  if (!fromRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Expected source node id, got '${toks[0].text}'`, bodyLineOffset),
    );
    return;
  }

  let curFrom = fromRes.id;
  let curStartTok = toks[0];
  let pos = fromRes.nextIdx;

  while (pos < toks.length && toks[pos].kind === 'arrow') {
    const arrTok = toks[pos];
    let bidir = false;
    let label: string | undefined;

    if (DIRECTED_ARROWS.has(arrTok.text)) {
      pos++;
      if (toks[pos]?.kind === 'punct' && toks[pos].text === '|') {
        const endPipe = toks.findIndex((t, i) => i > pos && t.kind === 'punct' && t.text === '|');
        if (endPipe === -1) {
          diagnostics.push(
            makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Unclosed |...| edge label', bodyLineOffset),
          );
          return;
        }
        label = body.slice(toks[pos].span.end.offset, toks[endPipe].span.start.offset).trim();
        pos = endPipe + 1;
      }
    } else if (BIDIR_ARROWS.has(arrTok.text)) {
      bidir = true;
      pos++;
      if (toks[pos]?.kind === 'punct' && toks[pos].text === '|') {
        const endPipe = toks.findIndex((t, i) => i > pos && t.kind === 'punct' && t.text === '|');
        if (endPipe === -1) {
          diagnostics.push(
            makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Unclosed |...| edge label', bodyLineOffset),
          );
          return;
        }
        label = body.slice(toks[pos].span.end.offset, toks[endPipe].span.start.offset).trim();
        pos = endPipe + 1;
      }
    } else if (arrTok.text === '--') {
      const nextArr = toks.findIndex((t, i) => i > pos && t.kind === 'arrow' && DIRECTED_ARROWS.has(t.text));
      if (nextArr === -1) {
        diagnostics.push(
          makeError(arrTok.span.start.line, arrTok.span.start.column, `Expected '-->' after '--' edge label`, bodyLineOffset),
        );
        return;
      }
      label = body.slice(arrTok.span.end.offset, toks[nextArr].span.start.offset).trim();
      pos = nextArr + 1;
    } else {
      diagnostics.push(
        makeError(arrTok.span.start.line, arrTok.span.start.column, `Unsupported DAG edge operator '${arrTok.text}'`, bodyLineOffset),
      );
      return;
    }

    const toRes = readIdentifier(toks, pos, body);
    if (!toRes) {
      const errTok = toks[pos] ?? arrTok;
      diagnostics.push(
        makeError(errTok.span.start.line, errTok.span.start.column, `Expected target node id after '${arrTok.text}'`, bodyLineOffset),
      );
      return;
    }
    pos = toRes.nextIdx;

    let endTok = toks[pos - 1];
    if (pos < toks.length && toks[pos].kind !== 'arrow') {
      const lbl = parseLabelToken(toks[pos]);
      if (lbl !== null) {
        label = lbl;
        endTok = toks[pos];
        pos++;
      } else if (toks[pos].kind === 'punct' && toks[pos].text === ':') {
        const restStart = toks[pos + 1];
        if (restStart) {
          let restEndIdx = toks.length - 1;
          for (let j = pos + 1; j < toks.length; j++) {
            if ((toks[j].kind === 'punct' && toks[j].text === '[') || toks[j].kind === 'arrow') {
              restEndIdx = j - 1;
              break;
            }
          }
          if (restEndIdx >= pos + 1) {
            label = rawSlice(body, restStart, toks[restEndIdx]).trim();
            endTok = toks[restEndIdx];
            pos = restEndIdx + 1;
          } else {
            pos++;
          }
        } else {
          pos++;
        }
      }
    }

    let edgeId: string | undefined;
    let weight = 1;
    let attrs: Record<string, unknown> | undefined;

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
        for (const entry of entries) {
          if (entry.key === 'weight' && typeof entry.value === 'number' && Number.isFinite(entry.value)) {
            weight = entry.value;
          } else if (entry.key === 'id' && typeof entry.value === 'string' && entry.value.length > 0) {
            edgeId = entry.value;
          } else {
            attrs ??= {};
            attrs[entry.key] = entry.value;
          }
        }
        endTok = toks[closeIdx];
        pos = closeIdx + 1;
      } else {
        pos = toks.length;
      }
    }

    if (bidir) {
      attrs ??= {};
      attrs.confounder = true;
      attrs.bidirectional = true;
    }

    const span = shiftSpan({ start: curStartTok.span.start, end: endTok.span.end }, bodyLineOffset, bodyStartOffset);
    edges.push({
      id: edgeId ?? `e${edges.length + 1}`,
      from: curFrom,
      to: toRes.id,
      weight,
      ...(label !== undefined ? { label } : {}),
      ...(attrs && Object.keys(attrs).length > 0 ? { attrs } : {}),
      span,
    });

    curFrom = toRes.id;
    curStartTok = toks[toRes.nextIdx - 1];
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in DAG edge`, bodyLineOffset),
    );
  }
}

function parseDagNodeLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  nodes: NodeSpec[],
  nodeIndexById: Map<string, number>,
): void {
  const toks = line.tokens;
  let pos = 0;
  let roleModifier: string | undefined;

  if (NODE_ROLE_MODIFIERS.has(toks[0].text) && canStartNodeId(toks[1])) {
    roleModifier = toks[0].text;
    pos = 1;
  }

  const idRes = readIdentifier(toks, pos, body);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[pos]?.span.start.line ?? toks[0].span.start.line, toks[pos]?.span.start.column ?? toks[0].span.start.column, 'Expected DAG node identifier', bodyLineOffset),
    );
    return;
  }
  pos = idRes.nextIdx;

  let label: string | undefined;
  const lbl = parseLabelToken(toks[pos]);
  if (lbl !== null) {
    label = lbl;
    pos++;
  }

  let attrs: Record<string, unknown> | undefined;
  if (roleModifier === 'observed') attrs = { observed: true };
  else if (roleModifier === 'latent') attrs = { latent: true };
  else if (roleModifier === 'bottom') attrs = { bottom: true };
  else if (roleModifier === 'top') attrs = { top: true };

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
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in DAG node '${idRes.id}'`, bodyLineOffset),
    );
  }

  const span = shiftSpan(
    { start: toks[0].span.start, end: toks[toks.length - 1].span.end },
    bodyLineOffset,
    bodyStartOffset,
  );
  upsertDagNode(nodes, nodeIndexById, {
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    ...(attrs && Object.keys(attrs).length > 0 ? { attrs } : {}),
    span,
  });
}

function buildDagSnapshot(ir: DagDialectIR): DagSnapshot {
  return {
    mode: ir.mode,
    accTitle: ir.accTitle,
    accDescr: ir.accDescr,
    nodes: ir.nodes.map((n) => ({
      id: n.id,
      ...(n.label !== undefined ? { label: n.label } : {}),
      ...(n.attrs !== undefined ? { attrs: { ...n.attrs } } : {}),
    })),
    edges: ir.edges.map((e) => ({
      ...(e.id !== undefined ? { id: e.id } : {}),
      from: e.from,
      to: e.to,
      ...(e.weight !== undefined ? { weight: e.weight } : {}),
      ...(e.label !== undefined ? { label: e.label } : {}),
      ...(e.attrs !== undefined ? { attrs: { ...e.attrs } } : {}),
    })),
    interventions: (ir.interventions ?? []).map((iv) => ({
      variable: iv.variable,
      value: iv.value,
    })),
  };
}

function dagSnapshotMatches(ir: DagDialectIR, snap: DagSnapshot): boolean {
  return deepEqual(buildDagSnapshot(ir), snap);
}

/** Parse a `dag` (`poset`, `causalDag`, `hasse`, `lattice`) diagram into a validated `DagIR`. */
export function parseDag(source: string, pre?: PreprocessedSource): DagHypergraphParseResult<DagDialectIR> {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, bodyStartOffset, comments, diagnostics, envelope, eol, rawLines, tokens, trailingNewline } = p;
  const logicalLines = collectLogicalLines(tokens, comments, body);

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty DAG diagram', bodyLineOffset));
    const emptyIr: DagDialectIR = {
      type: 'dag',
      keyword: 'dag',
      mode: 'dependency',
      nodes: [],
      edges: [],
      envelope,
    };
    return { ir: emptyIr, diagnostics: dedupDiagnostics(diagnostics) };
  }

  const hdr = logicalLines[0];
  const keyword = hdr.tokens[0].text;
  if (!DAG_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected DAG keyword, got '${keyword}'`, bodyLineOffset),
    );
  }

  let mode: DagMode = defaultDagModeForKeyword(keyword);
  let direction: string | undefined;
  const headerArgs: string[] = [];

  for (let i = 1; i < hdr.tokens.length; i++) {
    const t = hdr.tokens[i];
    const parsedMode = parseDagModeToken(t.text);
    if (parsedMode) {
      mode = parsedMode;
      headerArgs.push(t.text);
    } else if (VALID_DIRECTIONS.has(t.text)) {
      direction = t.text;
      headerArgs.push(t.text);
    } else {
      diagnostics.push(
        makeError(t.span.start.line, t.span.start.column, `Unexpected token '${t.text}' in DAG header`, bodyLineOffset),
      );
    }
  }

  const headerState: HeaderDirectiveState = {
    accTitle: envelope.accTitle ?? undefined,
    accDescr: envelope.accDescr ?? undefined,
  };
  const nodes: NodeSpec[] = [];
  const nodeIndexById = new Map<string, number>();
  const edges: EdgeSpec[] = [];
  const interventions: DagIntervention[] = [];
  let indentUnit = '  ';

  for (let i = 1; i < logicalLines.length; i++) {
    const line = logicalLines[i];
    if (line.indent.length > 0 && indentUnit === '  ' && line.indent.length <= 4) {
      indentUnit = line.indent;
    }
    const toks = line.tokens;
    if (tryParseHeaderDirectiveLine(line, body, bodyLineOffset, headerState, diagnostics)) {
      continue;
    }
    if (toks[0].text === 'mode' && toks[1]?.text === ':') {
      const mVal = toks.length === 3 ? parseDagModeToken(toks[2].text) : null;
      if (!mVal) {
        const errTok = toks[2] ?? toks[1];
        diagnostics.push(
          makeError(errTok.span.start.line, errTok.span.start.column, `Invalid DAG mode '${toks[2]?.text ?? ''}'`, bodyLineOffset),
        );
      } else {
        mode = mVal;
      }
      continue;
    }
    if (toks[0].text === 'do' && toks[1]?.kind === 'punct' && toks[1].text === '(') {
      parseDoStatement(line, body, bodyLineOffset, bodyStartOffset, diagnostics, interventions);
      continue;
    }
    if (hasArrowBeforeAttrs(toks)) {
      parseDagEdgeLine(line, body, bodyLineOffset, bodyStartOffset, diagnostics, edges);
      continue;
    }
    parseDagNodeLine(line, body, bodyLineOffset, bodyStartOffset, diagnostics, nodes, nodeIndexById);
  }

  const irSpan = shiftSpan(
    { start: hdr.tokens[0].span.start, end: logicalLines[logicalLines.length - 1].tokens.at(-1)!.span.end },
    bodyLineOffset,
    bodyStartOffset,
  );

  const ir: DagDialectIR = {
    type: 'dag',
    keyword,
    mode,
    nodes,
    edges,
    ...(interventions.length > 0 ? { interventions } : {}),
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    span: irSpan,
    envelope,
  };

  diagnostics.push(...coreValidate(ir));
  ir.analysis = computeDagAnalysis(ir);

  const meta: DagSyntaxMeta = {
    ...(direction !== undefined ? { direction } : {}),
    ...(headerState.bodyDirection !== undefined ? { bodyDirection: headerState.bodyDirection } : {}),
    ...(headerArgs.length > 0 ? { headerArgs } : {}),
    eol,
    trailingNewline,
    indentUnit,
    rawLines,
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    snapshot: buildDagSnapshot(ir),
  };
  ir.meta = meta;

  return { ir, diagnostics: dedupDiagnostics(diagnostics) };
}

function serializeCanonicalDagBody(ir: DagDialectIR, indent: string): string[] {
  const kw = ir.keyword && DAG_KEYWORDS.includes(ir.keyword) ? ir.keyword : 'dag';
  const mode = ir.mode ?? defaultDagModeForKeyword(kw);
  const dir = ir.meta?.direction;
  const lines: string[] = [];

  if (kw === 'dag' || kw === 'poset') {
    lines.push(`${kw} ${mode}${dir ? ` ${dir}` : ''}`);
  } else {
    lines.push(`${kw}${dir ? ` ${dir}` : ''}`);
    if (mode !== defaultDagModeForKeyword(kw)) {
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

  const nodeSkipKeys = new Set<string>();
  for (const node of ir.nodes ?? []) {
    nodeSkipKeys.clear();
    let prefix = '';
    if (node.attrs?.latent === true) {
      prefix = 'latent ';
      nodeSkipKeys.add('latent');
    } else if (node.attrs?.observed === true) {
      prefix = 'observed ';
      nodeSkipKeys.add('observed');
    } else if (node.attrs?.bottom === true) {
      prefix = 'bottom ';
      nodeSkipKeys.add('bottom');
    } else if (node.attrs?.top === true) {
      prefix = 'top ';
      nodeSkipKeys.add('top');
    }
    const labelPart = node.label !== undefined ? ` ${JSON.stringify(node.label)}` : '';
    const attrPart = formatAttrBlock(node.attrs, [], nodeSkipKeys);
    lines.push(`${indent}${prefix}${formatIdentifier(node.id)}${labelPart}${attrPart}`);
  }

  const bidirSkip = new Set(['confounder', 'bidirectional']);
  const emptySkip = new Set<string>();
  const edges = ir.edges ?? [];
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    const bidir = e.attrs?.confounder === true || e.attrs?.bidirectional === true;
    const op = bidir ? '<-->' : '-->';
    const labelPart = e.label !== undefined ? ` ${JSON.stringify(e.label)}` : '';
    const extraPairs: Array<[string, unknown]> = [];
    if (e.weight !== undefined && e.weight !== 1) extraPairs.push(['weight', e.weight]);
    if (e.id !== undefined && e.id !== `e${i + 1}`) extraPairs.push(['id', e.id]);
    const attrPart = formatAttrBlock(e.attrs, extraPairs, bidir ? bidirSkip : emptySkip);
    lines.push(`${indent}${formatIdentifier(e.from)} ${op} ${formatIdentifier(e.to)}${labelPart}${attrPart}`);
  }

  for (const iv of ir.interventions ?? []) {
    lines.push(`${indent}do(${formatIdentifier(iv.variable)}=${formatScalarValue(iv.value)})`);
  }

  return lines;
}

/** Serialize any `DagIR` or `DagDialectIR` into lossless, byte-idempotent Mallard text. */
export function serializeDag(ir: DagDialectIR): string {
  const meta = ir.meta;
  const eol = meta?.eol ?? '\n';
  const trailingNewline = meta ? meta.trailingNewline : true;
  const kw = ir.keyword || 'dag';

  const bodyLines =
    meta && dagSnapshotMatches(ir, meta.snapshot)
      ? meta.rawLines
      : serializeCanonicalDagBody(ir, meta?.indentUnit ?? '  ');

  return serializeWithEnvelope(ir.envelope, kw, bodyLines, eol, trailingNewline);
}
