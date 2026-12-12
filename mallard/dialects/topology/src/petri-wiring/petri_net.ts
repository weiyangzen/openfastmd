import { validate as coreValidate } from '@mallard/core';
import type { PetriArc, PetriNetIR, PetriPlace, PetriTransition } from '@mallard/core';
import type { Diagnostic, SourceSpan, Token } from '@mallard/spec';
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
  PetriNetDialectIR,
  PetriNetSnapshot,
  PetriNetSyntaxMeta,
  PetriWiringParseResult,
} from './types.ts';

export const PETRI_NET_KEYWORDS: readonly string[] = Object.freeze(['petriNet', 'petri']);

const STANDARD_ARROWS = new Set(['-->', '->']);
const INHIBITOR_ARROWS = new Set(['o-->', 'o->']);
const ALL_PETRI_ARROW_TOKENS = new Set(['-->', '->', '--', 'o-->', 'o->', 'o--']);
const STRICT_NUM_RE = /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

interface EndpointRecord {
  id: string;
  span: SourceSpan;
}

interface ParsedPetriArc {
  arc: PetriArc;
  fromRef: EndpointRecord;
  toRef: EndpointRecord;
  label?: string;
}

function isPetriArcLine(toks: readonly Token[]): boolean {
  for (const t of toks) {
    if (t.kind === 'punct' && t.text === '[') break;
    if (t.kind === 'arrow' && ALL_PETRI_ARROW_TOKENS.has(t.text)) return true;
  }
  return false;
}

function parsePlaceLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  places: PetriPlace[],
  placeExtras: Array<Record<string, unknown> | undefined>,
  negativeTokenSpans: Map<string, SourceSpan>,
): void {
  const toks = line.tokens;
  const idRes = readIdentifier(toks, 1, body);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, 'Expected place identifier', bodyLineOffset),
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

  let tokens: number | undefined;
  let extras: Record<string, unknown> | undefined;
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
        if (entry.key === 'tokens' || entry.key === 'M0' || entry.key === 'marking') {
          if (typeof entry.value === 'number' && Number.isFinite(entry.value) && Number.isInteger(entry.value)) {
            tokens = entry.value;
            if (entry.value < 0) negativeTokenSpans.set(idRes.id, entry.span);
          } else {
            diagnostics.push(
              makeError(
                entry.span.start.line,
                entry.span.start.column,
                `Petri place '${idRes.id}' tokens must be an integer, got '${String(entry.value)}'`,
              ),
            );
          }
        } else {
          extras ??= {};
          extras[entry.key] = entry.value;
        }
      }
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in place '${idRes.id}'`, bodyLineOffset),
    );
  }

  const span = shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset, bodyStartOffset);
  places.push({
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    ...(tokens !== undefined ? { tokens } : {}),
    span,
  });
  placeExtras.push(extras);
}

function parseTransitionLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  transitions: PetriTransition[],
  transitionExtras: Array<Record<string, unknown> | undefined>,
): void {
  const toks = line.tokens;
  const idRes = readIdentifier(toks, 1, body);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, 'Expected transition identifier', bodyLineOffset),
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

  let gate: string | undefined;
  let extras: Record<string, unknown> | undefined;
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
        if (entry.key === 'gate') {
          gate = String(entry.value);
        } else if (entry.key === 'human' && entry.value === true) {
          gate = 'human';
        } else {
          extras ??= {};
          extras[entry.key] = entry.value;
        }
      }
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in transition '${idRes.id}'`, bodyLineOffset),
    );
  }

  const span = shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset, bodyStartOffset);
  transitions.push({
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    ...(gate !== undefined ? { gate } : {}),
    span,
  });
  transitionExtras.push(extras);
}

function parsePetriArcLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  out: ParsedPetriArc[],
): void {
  const toks = line.tokens;
  const fromRes = readIdentifier(toks, 0, body);
  if (!fromRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Expected source identifier, got '${toks[0].text}'`, bodyLineOffset),
    );
    return;
  }

  let curFrom: EndpointRecord = {
    id: fromRes.id,
    span: shiftSpan(fromRes.span, bodyLineOffset, bodyStartOffset),
  };
  let curStartTok = toks[0];
  let pos = fromRes.nextIdx;

  while (pos < toks.length && toks[pos].kind === 'arrow' && ALL_PETRI_ARROW_TOKENS.has(toks[pos].text)) {
    const arrTok = toks[pos];
    let inhibitor = false;
    let weight = 1;
    let label: string | undefined;

    const assignMidWeightOrLabel = (raw: string, errTok: Token): boolean => {
      const trimmed = raw.trim();
      if (STRICT_NUM_RE.test(trimmed)) {
        const w = Number(trimmed);
        if (!Number.isFinite(w) || w <= 0) {
          diagnostics.push(
            makeError(errTok.span.start.line, errTok.span.start.column, `Petri arc weight must be positive, got '${trimmed}'`, bodyLineOffset),
          );
          return false;
        }
        weight = w;
        return true;
      }
      if (trimmed.length > 0) label = trimmed;
      return true;
    };

    if (STANDARD_ARROWS.has(arrTok.text) || INHIBITOR_ARROWS.has(arrTok.text)) {
      inhibitor = INHIBITOR_ARROWS.has(arrTok.text);
      pos++;
      if (toks[pos]?.kind === 'punct' && toks[pos].text === '|') {
        const endPipe = toks.findIndex((t, i) => i > pos && t.kind === 'punct' && t.text === '|');
        if (endPipe === -1) {
          diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Unclosed |...| arc annotation', bodyLineOffset));
          return;
        }
        assignMidWeightOrLabel(body.slice(toks[pos].span.end.offset, toks[endPipe].span.start.offset), toks[pos]);
        pos = endPipe + 1;
      }
    } else if (arrTok.text === '--' || arrTok.text === 'o--') {
      inhibitor = arrTok.text === 'o--';
      const nextArr = toks.findIndex((t, i) => i > pos && t.kind === 'arrow' && STANDARD_ARROWS.has(t.text));
      if (nextArr === -1) {
        diagnostics.push(
          makeError(arrTok.span.start.line, arrTok.span.start.column, `Expected '-->' after '${arrTok.text}'`, bodyLineOffset),
        );
        return;
      }
      assignMidWeightOrLabel(body.slice(arrTok.span.end.offset, toks[nextArr].span.start.offset), arrTok);
      pos = nextArr + 1;
    }

    const toRes = readIdentifier(toks, pos, body);
    if (!toRes) {
      const errTok = toks[pos] ?? arrTok;
      diagnostics.push(
        makeError(errTok.span.start.line, errTok.span.start.column, `Expected target identifier after '${arrTok.text}'`, bodyLineOffset),
      );
      return;
    }
    const toRef: EndpointRecord = {
      id: toRes.id,
      span: shiftSpan(toRes.span, bodyLineOffset, bodyStartOffset),
    };
    pos = toRes.nextIdx;
    let endTok = toks[pos - 1];

    if (pos < toks.length && toks[pos].kind !== 'arrow') {
      const lbl = parseLabelToken(toks[pos]);
      if (lbl !== null) {
        label = lbl;
        endTok = toks[pos];
        pos++;
      }
    }

    let arcId: string | undefined;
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
            if (entry.value <= 0) {
              diagnostics.push(makeError(entry.span.start.line, entry.span.start.column, `Petri arc weight must be positive, got '${entry.value}'`));
            } else {
              weight = entry.value;
            }
          } else if (entry.key === 'inhibitor' && typeof entry.value === 'boolean') {
            inhibitor = entry.value;
          } else if (entry.key === 'id' && typeof entry.value === 'string' && entry.value.length > 0) {
            arcId = entry.value;
          }
        }
        endTok = toks[closeIdx];
        pos = closeIdx + 1;
      } else {
        pos = toks.length;
      }
    }

    const span = shiftSpan({ start: curStartTok.span.start, end: endTok.span.end }, bodyLineOffset, bodyStartOffset);
    out.push({
      arc: {
        id: arcId ?? `e${out.length + 1}`,
        from: curFrom.id,
        to: toRef.id,
        weight,
        ...(inhibitor ? { inhibitor: true } : {}),
        span,
      },
      fromRef: curFrom,
      toRef,
      label,
    });

    curFrom = toRef;
    curStartTok = toks[toRes.nextIdx - 1];
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in Petri arc`, bodyLineOffset),
    );
  }
}

function buildPetriSnapshot(ir: PetriNetDialectIR): PetriNetSnapshot {
  return {
    accTitle: ir.accTitle,
    accDescr: ir.accDescr,
    places: ir.places.map((p) => ({
      id: p.id,
      ...(p.label !== undefined ? { label: p.label } : {}),
      ...(p.tokens !== undefined ? { tokens: p.tokens } : {}),
    })),
    transitions: ir.transitions.map((t) => ({
      id: t.id,
      ...(t.label !== undefined ? { label: t.label } : {}),
      ...(t.gate !== undefined ? { gate: t.gate } : {}),
    })),
    arcs: ir.arcs.map((a) => ({
      ...(a.id !== undefined ? { id: a.id } : {}),
      from: a.from,
      to: a.to,
      ...(a.weight !== undefined ? { weight: a.weight } : {}),
      ...(a.inhibitor !== undefined ? { inhibitor: a.inhibitor } : {}),
    })),
  };
}

function petriSnapshotMatches(ir: PetriNetDialectIR, snap: PetriNetSnapshot): boolean {
  return deepEqual(buildPetriSnapshot(ir), snap);
}

/** Parse a `petriNet` or `petri` diagram into a `@mallard/core`-compatible `PetriNetIR`. */
export function parsePetriNet(source: string, pre?: PreprocessedSource): PetriWiringParseResult<PetriNetDialectIR> {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, bodyStartOffset, diagnostics, envelope, eol, rawLines, tokens, trailingNewline } = p;
  const logicalLines = collectLogicalLines(tokens, body);

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty Petri net diagram', bodyLineOffset));
    return {
      ir: { type: 'petriNet', keyword: 'petriNet', places: [], transitions: [], arcs: [], envelope },
      diagnostics: dedupDiagnostics(diagnostics),
    };
  }

  const hdr = logicalLines[0];
  const keyword = hdr.tokens[0].text;
  if (!PETRI_NET_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected Petri net keyword, got '${keyword}'`, bodyLineOffset),
    );
  }

  let direction: string | undefined;
  for (let i = 1; i < hdr.tokens.length; i++) {
    const t = hdr.tokens[i];
    if (VALID_DIRECTIONS.has(t.text) && !direction) {
      direction = t.text;
    } else {
      diagnostics.push(
        makeError(t.span.start.line, t.span.start.column, `Unexpected token '${t.text}' in Petri net header`, bodyLineOffset),
      );
    }
  }

  const headerState: HeaderDirectiveState = {
    accTitle: envelope.accTitle ?? undefined,
    accDescr: envelope.accDescr ?? undefined,
  };
  const places: PetriPlace[] = [];
  const transitions: PetriTransition[] = [];
  const parsedArcs: ParsedPetriArc[] = [];
  const placeExtras: Array<Record<string, unknown> | undefined> = [];
  const transitionExtras: Array<Record<string, unknown> | undefined> = [];
  const negativeTokenSpans = new Map<string, SourceSpan>();
  let indentUnit = '  ';

  for (let i = 1; i < logicalLines.length; i++) {
    const line = logicalLines[i];
    if (line.indent.length > 0 && indentUnit === '  ' && line.indent.length <= 4) {
      indentUnit = line.indent;
    }
    const toks = line.tokens;
    const head = toks[0].text;
    if (tryParseHeaderDirectiveLine(line, body, bodyLineOffset, headerState, diagnostics)) continue;
    if (head === 'place' && toks[1]?.kind !== 'arrow') {
      parsePlaceLine(line, body, bodyLineOffset, bodyStartOffset, diagnostics, places, placeExtras, negativeTokenSpans);
      continue;
    }
    if (head === 'transition' && toks[1]?.kind !== 'arrow') {
      parseTransitionLine(line, body, bodyLineOffset, bodyStartOffset, diagnostics, transitions, transitionExtras);
      continue;
    }
    if (isPetriArcLine(toks)) {
      parsePetriArcLine(line, body, bodyLineOffset, bodyStartOffset, diagnostics, parsedArcs);
      continue;
    }
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Unrecognized Petri net statement '${head}'`, bodyLineOffset),
    );
  }

  const knownIds = new Set([...places.map((x) => x.id), ...transitions.map((x) => x.id)]);
  for (const pa of parsedArcs) {
    if (!knownIds.has(pa.fromRef.id)) {
      diagnostics.push(makeError(pa.fromRef.span.start.line, pa.fromRef.span.start.column, `Undeclared Petri net node '${pa.fromRef.id}'`));
    }
    if (!knownIds.has(pa.toRef.id)) {
      diagnostics.push(makeError(pa.toRef.span.start.line, pa.toRef.span.start.column, `Undeclared Petri net node '${pa.toRef.id}'`));
    }
  }

  const irSpan = shiftSpan(
    { start: hdr.tokens[0].span.start, end: logicalLines[logicalLines.length - 1].tokens.at(-1)!.span.end },
    bodyLineOffset,
    bodyStartOffset,
  );
  const ir: PetriNetDialectIR = {
    type: 'petriNet',
    keyword,
    places,
    transitions,
    arcs: parsedArcs.map((pa) => pa.arc),
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    span: irSpan,
    envelope,
  };

  for (const d of coreValidate(ir)) {
    if (d.code === 'E_PETRI_NEGATIVE_TOKENS') {
      const m = /place '([^']+)'/.exec(d.message);
      const attrSpan = m ? negativeTokenSpans.get(m[1]) : undefined;
      diagnostics.push(attrSpan ? { ...d, line: attrSpan.start.line, column: attrSpan.start.column } : d);
    } else {
      diagnostics.push(d);
    }
  }

  const meta: PetriNetSyntaxMeta = {
    ...(direction !== undefined ? { direction } : {}),
    ...(headerState.bodyDirection !== undefined ? { bodyDirection: headerState.bodyDirection } : {}),
    eol,
    trailingNewline,
    indentUnit,
    rawLines,
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    ...(placeExtras.some(Boolean) ? { placeExtras } : {}),
    ...(transitionExtras.some(Boolean) ? { transitionExtras } : {}),
    ...(parsedArcs.some((a) => a.label !== undefined) ? { arcLabels: parsedArcs.map((a) => a.label) } : {}),
    snapshot: buildPetriSnapshot(ir),
  };
  ir.meta = meta;
  return { ir, diagnostics: dedupDiagnostics(diagnostics) };
}

function serializeCanonicalPetriBody(ir: PetriNetDialectIR, indent: string): string[] {
  const kw = ir.keyword && PETRI_NET_KEYWORDS.includes(ir.keyword) ? ir.keyword : 'petriNet';
  const dir = ir.meta?.direction;
  const lines: string[] = [`${kw}${dir ? ` ${dir}` : ''}`];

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

  ir.places.forEach((p, idx) => {
    const labelPart = p.label !== undefined ? ` ${JSON.stringify(p.label)}` : '';
    const extraPairs: Array<[string, unknown]> = p.tokens !== undefined ? [['tokens', p.tokens]] : [];
    const attrPart = formatAttrBlock(ir.meta?.placeExtras?.[idx], extraPairs);
    lines.push(`${indent}place ${formatIdentifier(p.id)}${labelPart}${attrPart}`);
  });

  ir.transitions.forEach((t, idx) => {
    const labelPart = t.label !== undefined ? ` ${JSON.stringify(t.label)}` : '';
    const extraPairs: Array<[string, unknown]> = t.gate !== undefined ? [['gate', t.gate]] : [];
    const attrPart = formatAttrBlock(ir.meta?.transitionExtras?.[idx], extraPairs);
    lines.push(`${indent}transition ${formatIdentifier(t.id)}${labelPart}${attrPart}`);
  });

  ir.arcs.forEach((a, idx) => {
    const w = a.weight ?? 1;
    let op = '-->';
    if (a.inhibitor) {
      op = w !== 1 ? `o--${w}-->` : 'o-->';
    } else if (w !== 1) {
      op = `--${w}-->`;
    }
    const lbl = ir.meta?.arcLabels?.[idx];
    const labelPart = lbl !== undefined ? ` ${JSON.stringify(lbl)}` : '';
    lines.push(`${indent}${formatIdentifier(a.from)} ${op} ${formatIdentifier(a.to)}${labelPart}`);
  });

  return lines;
}

/** Serialize any `PetriNetIR` or `PetriNetDialectIR` to lossless, byte-idempotent Mallard text. */
export function serializePetriNet(ir: PetriNetDialectIR): string {
  const meta = ir.meta;
  const eol = meta?.eol ?? '\n';
  const trailingNewline = meta ? meta.trailingNewline : true;
  const kw = ir.keyword || 'petriNet';
  const bodyLines =
    meta && petriSnapshotMatches(ir, meta.snapshot)
      ? meta.rawLines
      : serializeCanonicalPetriBody(ir, meta?.indentUnit ?? '  ');
  return serializeWithEnvelope(ir.envelope, kw, bodyLines, eol, trailingNewline);
}

/** Return transitions enabled under the current place token marking (respecting weights & inhibitor arcs). */
export function enabledTransitions(ir: PetriNetIR): PetriTransition[] {
  const tokensByPlace = new Map(ir.places.map((p) => [p.id, p.tokens ?? 0]));
  return ir.transitions.filter((t) => {
    for (const arc of ir.arcs) {
      if (arc.to !== t.id) continue;
      const available = tokensByPlace.get(arc.from);
      if (available === undefined) continue;
      const w = arc.weight ?? 1;
      if (arc.inhibitor) {
        if (available >= w) return false;
      } else if (available < w) {
        return false;
      }
    }
    return true;
  });
}

/** Purely fire an enabled transition and return the updated `PetriNetIR` marking. */
export function fireTransition(ir: PetriNetIR, transitionId: string): PetriNetIR {
  const enabled = enabledTransitions(ir).some((t) => t.id === transitionId);
  if (!enabled) {
    throw new Error(`Transition '${transitionId}' is not enabled or does not exist`);
  }
  const nextTokens = new Map(ir.places.map((p) => [p.id, p.tokens ?? 0]));
  for (const arc of ir.arcs) {
    const w = arc.weight ?? 1;
    if (arc.to === transitionId && !arc.inhibitor && nextTokens.has(arc.from)) {
      nextTokens.set(arc.from, nextTokens.get(arc.from)! - w);
    } else if (arc.from === transitionId && !arc.inhibitor && nextTokens.has(arc.to)) {
      nextTokens.set(arc.to, nextTokens.get(arc.to)! + w);
    }
  }
  return {
    ...ir,
    places: ir.places.map((p) => ({ ...p, tokens: nextTokens.get(p.id) ?? 0 })),
  };
}
