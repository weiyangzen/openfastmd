import { validate as coreValidate } from '@mallard/core';
import type { WiringBox, WiringDiagramIR, WiringPort, WiringWire } from '@mallard/core';
import type { Diagnostic, SourceSpan, Token } from '@mallard/spec';
import {
  collectLogicalLines,
  dedupDiagnostics,
  deepEqual,
  findClosingDelimiter,
  formatAttrBlock,
  formatIdentifier,
  isAdjacent,
  makeError,
  parseAttributeBlock,
  parseLabelToken,
  posAtBodyOffset,
  preprocessSource,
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
  PetriWiringParseResult,
  WiringDiagramDialectIR,
  WiringDiagramSnapshot,
  WiringDiagramSyntaxMeta,
} from './types.ts';

export const WIRING_DIAGRAM_KEYWORDS: readonly string[] = Object.freeze([
  'wiringDiagram',
  'stringDiagram',
  'portGraph',
]);

const WIRE_ARROWS = new Set(['->', '-->']);

interface ParsedEndpoint {
  endpoint: string;
  span: SourceSpan;
  nextIdx: number;
}

interface ParsedWireMeta {
  wire: WiringWire;
  fromSpan: SourceSpan;
  toSpan: SourceSpan;
  attrs?: Record<string, unknown>;
}

function parsePortGroup(
  body: string,
  openTok: Token,
  closeTok: Token,
  defaultDir: 'in' | 'out',
  lineOffset: number,
  offsetShift: number,
  diagnostics: Diagnostic[],
  inputs: WiringPort[],
  outputs: WiringPort[],
): void {
  const startOff = openTok.span.end.offset;
  const endOff = closeTok.span.start.offset;
  const inner = body.slice(startOff, endOff);
  const segs = splitTopLevelCommas(inner, true);

  for (const seg of segs) {
    const rawSeg = inner.slice(seg.start, seg.end);
    const leadWs = rawSeg.length - rawSeg.trimStart().length;
    const trimmed = rawSeg.trim();
    if (!trimmed) continue;

    const absStart = startOff + seg.start + leadWs;
    const span: SourceSpan = {
      start: shiftPos(posAtBodyOffset(body, absStart), lineOffset, offsetShift),
      end: shiftPos(posAtBodyOffset(body, absStart + trimmed.length), lineOffset, offsetShift),
    };

    let dir: 'in' | 'out' = defaultDir;
    let spec = trimmed;
    const dirMatch = /^(in|out)\s+([\s\S]+)$/.exec(trimmed);
    if (dirMatch) {
      dir = dirMatch[1] as 'in' | 'out';
      spec = dirMatch[2].trim();
    }

    const colonIdx = spec.indexOf(':');
    if (colonIdx === -1) {
      diagnostics.push(
        makeError(span.start.line, span.start.column, `Expected '<portName>: <Type>' in port specification '${trimmed}'`),
      );
      continue;
    }

    const name = spec.slice(0, colonIdx).trim();
    const type = spec.slice(colonIdx + 1).trim().replace(/\s+/g, ' ');
    if (!name || !type) {
      diagnostics.push(
        makeError(span.start.line, span.start.column, `Incomplete port declaration '${trimmed}'`),
      );
      continue;
    }
    const port: WiringPort = { name, type, span };
    if (dir === 'in') inputs.push(port);
    else outputs.push(port);
  }
}

function parseBoxLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  boxes: WiringBox[],
  seenBoxIds: Set<string>,
  boxAttrs: Array<Record<string, unknown> | undefined>,
): void {
  const toks = line.tokens;
  const idRes = readIdentifier(toks, 1, body, false);
  if (!idRes) {
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, 'Expected box identifier', bodyLineOffset),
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

  const inputs: WiringPort[] = [];
  const outputs: WiringPort[] = [];

  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '(') {
    const closeIdx = findClosingDelimiter(toks, pos, '(', ')');
    if (closeIdx === -1) {
      diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Unclosed port group "("', bodyLineOffset));
      return;
    }
    parsePortGroup(body, toks[pos], toks[closeIdx], 'in', bodyLineOffset, bodyStartOffset, diagnostics, inputs, outputs);
    pos = closeIdx + 1;
  }

  if (pos < toks.length && toks[pos].kind === 'arrow' && WIRE_ARROWS.has(toks[pos].text)) {
    const arrTok = toks[pos];
    pos++;
    if (pos >= toks.length || toks[pos].kind !== 'punct' || toks[pos].text !== '(') {
      const errTok = toks[pos] ?? arrTok;
      diagnostics.push(
        makeError(errTok.span.start.line, errTok.span.start.column, `Expected output port list '(...)' after '${arrTok.text}'`, bodyLineOffset),
      );
      return;
    }
    const closeIdx = findClosingDelimiter(toks, pos, '(', ')');
    if (closeIdx === -1) {
      diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Unclosed output port group "("', bodyLineOffset));
      return;
    }
    parsePortGroup(body, toks[pos], toks[closeIdx], 'out', bodyLineOffset, bodyStartOffset, diagnostics, inputs, outputs);
    pos = closeIdx + 1;
  }

  let attrs: Record<string, unknown> | undefined;
  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingDelimiter(toks, pos, '[', ']');
    if (closeIdx !== -1) {
      const entries = parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, bodyStartOffset, diagnostics);
      attrs = {};
      for (const e of entries) attrs[e.key] = e.value;
      pos = closeIdx + 1;
    } else {
      pos = toks.length;
    }
  }

  if (pos < toks.length) {
    diagnostics.push(
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in box '${idRes.id}'`, bodyLineOffset),
    );
  }

  if (seenBoxIds.has(idRes.id)) {
    diagnostics.push(
      makeError(toks[1].span.start.line, toks[1].span.start.column, `Duplicate box identifier '${idRes.id}'`, bodyLineOffset),
    );
  }
  seenBoxIds.add(idRes.id);

  const span = shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset, bodyStartOffset);
  boxes.push({
    id: idRes.id,
    ...(label !== undefined ? { label } : {}),
    inputs,
    outputs,
    span,
  });
  boxAttrs.push(attrs);
}

function readPortEndpoint(
  toks: readonly Token[],
  startIdx: number,
  body: string,
  lineOffset: number,
  offsetShift: number,
): ParsedEndpoint | null {
  const boxRes = readIdentifier(toks, startIdx, body, false);
  if (!boxRes) return null;
  let nextIdx = boxRes.nextIdx;
  let endPos = boxRes.span.end;
  let endpoint = boxRes.id;

  if (
    nextIdx < toks.length &&
    toks[nextIdx].kind === 'punct' &&
    toks[nextIdx].text === '.' &&
    isAdjacent(toks[nextIdx - 1], toks[nextIdx])
  ) {
    const dotTok = toks[nextIdx];
    nextIdx++;
    endPos = dotTok.span.end;
    endpoint = `${boxRes.id}.`;
    if (nextIdx < toks.length && isAdjacent(dotTok, toks[nextIdx])) {
      const portRes = readIdentifier(toks, nextIdx, body, false);
      if (portRes) {
        endpoint = `${boxRes.id}.${portRes.id}`;
        nextIdx = portRes.nextIdx;
        endPos = portRes.span.end;
      }
    }
  }

  return {
    endpoint,
    span: shiftSpan({ start: boxRes.span.start, end: endPos }, lineOffset, offsetShift),
    nextIdx,
  };
}

function parseWireLine(
  line: LogicalLine,
  startIdx: number,
  isTrace: boolean,
  body: string,
  bodyLineOffset: number,
  bodyStartOffset: number,
  diagnostics: Diagnostic[],
  out: ParsedWireMeta[],
): void {
  const toks = line.tokens;
  const fromRes = readPortEndpoint(toks, startIdx, body, bodyLineOffset, bodyStartOffset);
  if (!fromRes) {
    const errTok = toks[startIdx] ?? toks[0];
    diagnostics.push(
      makeError(errTok.span.start.line, errTok.span.start.column, 'Expected source endpoint <box>.<port>', bodyLineOffset),
    );
    return;
  }

  let pos = fromRes.nextIdx;
  let label: string | undefined;
  const arrTok = toks[pos];
  if (!arrTok || arrTok.kind !== 'arrow') {
    const errTok = arrTok ?? toks[pos - 1];
    diagnostics.push(makeError(errTok.span.start.line, errTok.span.start.column, "Expected '->' in wire statement", bodyLineOffset));
    return;
  }

  if (WIRE_ARROWS.has(arrTok.text)) {
    pos++;
    if (toks[pos]?.kind === 'punct' && toks[pos].text === '|') {
      const endPipe = toks.findIndex((t, i) => i > pos && t.kind === 'punct' && t.text === '|');
      if (endPipe === -1) {
        diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Unclosed |...| wire label', bodyLineOffset));
        return;
      }
      label = body.slice(toks[pos].span.end.offset, toks[endPipe].span.start.offset).trim();
      pos = endPipe + 1;
    }
  } else if (arrTok.text === '--') {
    const nextArr = toks.findIndex((t, i) => i > pos && t.kind === 'arrow' && WIRE_ARROWS.has(t.text));
    if (nextArr === -1) {
      diagnostics.push(makeError(arrTok.span.start.line, arrTok.span.start.column, "Expected '-->' after '--' wire label", bodyLineOffset));
      return;
    }
    label = body.slice(arrTok.span.end.offset, toks[nextArr].span.start.offset).trim();
    pos = nextArr + 1;
  } else {
    diagnostics.push(makeError(arrTok.span.start.line, arrTok.span.start.column, `Unsupported wire operator '${arrTok.text}'`, bodyLineOffset));
    return;
  }

  const toRes = readPortEndpoint(toks, pos, body, bodyLineOffset, bodyStartOffset);
  if (!toRes) {
    const errTok = toks[pos] ?? arrTok;
    diagnostics.push(makeError(errTok.span.start.line, errTok.span.start.column, 'Expected target endpoint <box>.<port>', bodyLineOffset));
    return;
  }
  pos = toRes.nextIdx;

  const lbl = parseLabelToken(toks[pos]);
  if (lbl !== null) {
    label = lbl;
    pos++;
  }

  let wireId: string | undefined;
  let trace = isTrace;
  let attrs: Record<string, unknown> | undefined;
  if (pos < toks.length && toks[pos].kind === 'punct' && toks[pos].text === '[') {
    const closeIdx = findClosingDelimiter(toks, pos, '[', ']');
    if (closeIdx !== -1) {
      const entries = parseAttributeBlock(body, toks[pos], toks[closeIdx], bodyLineOffset, bodyStartOffset, diagnostics);
      for (const e of entries) {
        if (e.key === 'id' && typeof e.value === 'string' && e.value.length > 0) wireId = e.value;
        else if (e.key === 'trace' && typeof e.value === 'boolean') trace = e.value;
        else if (e.key === 'label' && typeof e.value === 'string') label = e.value;
        else {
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
      makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}' in wire`, bodyLineOffset),
    );
  }

  const span = shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset, bodyStartOffset);
  out.push({
    wire: {
      id: wireId ?? `w${out.length + 1}`,
      from: fromRes.endpoint,
      to: toRes.endpoint,
      ...(label !== undefined ? { label } : {}),
      ...(trace ? { trace: true } : {}),
      span,
    },
    fromSpan: fromRes.span,
    toSpan: toRes.span,
    attrs,
  });
}

function resolvePort(box: WiringBox | undefined, name: string, prefer: 'in' | 'out'): WiringPort | undefined {
  if (!box) return undefined;
  return prefer === 'out'
    ? box.outputs.find((p) => p.name === name) ?? box.inputs.find((p) => p.name === name)
    : box.inputs.find((p) => p.name === name) ?? box.outputs.find((p) => p.name === name);
}

function refineWiringDiagnostics(
  ir: WiringDiagramDialectIR,
  coreDiags: readonly Diagnostic[],
  wireMetas: readonly ParsedWireMeta[],
): Diagnostic[] {
  const boxMap = new Map(ir.boxes.map((b) => [b.id, b]));
  return coreDiags.map((d, idx) => {
    if (d.code !== 'E_PORT_UNKNOWN') return d;
    const wm = wireMetas.find(
      (m) => m.wire.span?.start.line === d.line && d.message.includes(`${m.wire.from} -> ${m.wire.to}`),
    ) ?? wireMetas[idx];
    if (!wm) return d;
    const [fb, fp] = wm.wire.from.split('.');
    const [tb, tp] = wm.wire.to.split('.');
    if (!fb || !fp || !resolvePort(boxMap.get(fb), fp, 'out')) {
      return { ...d, line: wm.fromSpan.start.line, column: wm.fromSpan.start.column };
    }
    if (!tb || !tp || !resolvePort(boxMap.get(tb), tp, 'in')) {
      return { ...d, line: wm.toSpan.start.line, column: wm.toSpan.start.column };
    }
    return d;
  });
}

function buildWiringSnapshot(ir: WiringDiagramDialectIR): WiringDiagramSnapshot {
  return {
    accTitle: ir.accTitle,
    accDescr: ir.accDescr,
    boxes: ir.boxes.map((b) => ({
      id: b.id,
      ...(b.label !== undefined ? { label: b.label } : {}),
      inputs: b.inputs.map((p) => ({ name: p.name, type: p.type })),
      outputs: b.outputs.map((p) => ({ name: p.name, type: p.type })),
    })),
    wires: ir.wires.map((w) => ({
      ...(w.id !== undefined ? { id: w.id } : {}),
      from: w.from,
      to: w.to,
      ...(w.label !== undefined ? { label: w.label } : {}),
      ...(w.trace !== undefined ? { trace: w.trace } : {}),
    })),
  };
}

function wiringSnapshotMatches(ir: WiringDiagramDialectIR, snap: WiringDiagramSnapshot): boolean {
  return deepEqual(buildWiringSnapshot(ir), snap);
}

/** Parse a `wiringDiagram`, `stringDiagram`, or `portGraph` into a `@mallard/core`-compatible `WiringDiagramIR`. */
export function parseWiringDiagram(
  source: string,
  pre?: PreprocessedSource,
): PetriWiringParseResult<WiringDiagramDialectIR> {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, bodyStartOffset, diagnostics, envelope, eol, rawLines, tokens, trailingNewline } = p;
  const logicalLines = collectLogicalLines(tokens, body);

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty wiring diagram', bodyLineOffset));
    return {
      ir: { type: 'wiringDiagram', keyword: 'wiringDiagram', boxes: [], wires: [], envelope },
      diagnostics: dedupDiagnostics(diagnostics),
    };
  }

  const hdr = logicalLines[0];
  const keyword = hdr.tokens[0].text;
  if (!WIRING_DIAGRAM_KEYWORDS.includes(keyword)) {
    diagnostics.push(
      makeError(hdr.tokens[0].span.start.line, hdr.tokens[0].span.start.column, `Expected wiring diagram keyword, got '${keyword}'`, bodyLineOffset),
    );
  }

  let direction: string | undefined;
  for (let i = 1; i < hdr.tokens.length; i++) {
    const t = hdr.tokens[i];
    if (VALID_DIRECTIONS.has(t.text) && !direction) {
      direction = t.text;
    } else {
      diagnostics.push(
        makeError(t.span.start.line, t.span.start.column, `Unexpected token '${t.text}' in wiring diagram header`, bodyLineOffset),
      );
    }
  }

  const headerState: HeaderDirectiveState = {
    accTitle: envelope.accTitle ?? undefined,
    accDescr: envelope.accDescr ?? undefined,
  };
  const boxes: WiringBox[] = [];
  const seenBoxIds = new Set<string>();
  const boxAttrs: Array<Record<string, unknown> | undefined> = [];
  const wireMetas: ParsedWireMeta[] = [];
  let indentUnit = '  ';

  for (let i = 1; i < logicalLines.length; i++) {
    const line = logicalLines[i];
    if (line.indent.length > 0 && indentUnit === '  ' && line.indent.length <= 4) {
      indentUnit = line.indent;
    }
    const toks = line.tokens;
    const head = toks[0].text;
    if (tryParseHeaderDirectiveLine(line, body, bodyLineOffset, headerState, diagnostics)) continue;
    if (head === 'box') {
      parseBoxLine(line, body, bodyLineOffset, bodyStartOffset, diagnostics, boxes, seenBoxIds, boxAttrs);
      continue;
    }
    if (head === 'wire') {
      parseWireLine(line, 1, false, body, bodyLineOffset, bodyStartOffset, diagnostics, wireMetas);
      continue;
    }
    if (head === 'trace') {
      parseWireLine(line, 1, true, body, bodyLineOffset, bodyStartOffset, diagnostics, wireMetas);
      continue;
    }
    if (toks.some((t) => t.kind === 'arrow')) {
      parseWireLine(line, 0, false, body, bodyLineOffset, bodyStartOffset, diagnostics, wireMetas);
      continue;
    }
    diagnostics.push(
      makeError(toks[0].span.start.line, toks[0].span.start.column, `Unrecognized wiring diagram statement '${head}'`, bodyLineOffset),
    );
  }

  const irSpan = shiftSpan(
    { start: hdr.tokens[0].span.start, end: logicalLines[logicalLines.length - 1].tokens.at(-1)!.span.end },
    bodyLineOffset,
    bodyStartOffset,
  );
  const ir: WiringDiagramDialectIR = {
    type: 'wiringDiagram',
    keyword,
    boxes,
    wires: wireMetas.map((wm) => wm.wire),
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    span: irSpan,
    envelope,
  };

  diagnostics.push(...refineWiringDiagnostics(ir, coreValidate(ir), wireMetas));

  const meta: WiringDiagramSyntaxMeta = {
    ...(direction !== undefined ? { direction } : {}),
    ...(headerState.bodyDirection !== undefined ? { bodyDirection: headerState.bodyDirection } : {}),
    eol,
    trailingNewline,
    indentUnit,
    rawLines,
    ...(headerState.accTitle !== undefined ? { accTitle: headerState.accTitle } : {}),
    ...(headerState.accDescr !== undefined ? { accDescr: headerState.accDescr } : {}),
    ...(boxAttrs.some(Boolean) ? { boxAttrs } : {}),
    ...(wireMetas.some((w) => Boolean(w.attrs)) ? { wireAttrs: wireMetas.map((w) => w.attrs) } : {}),
    snapshot: buildWiringSnapshot(ir),
  };
  ir.meta = meta;
  return { ir, diagnostics: dedupDiagnostics(diagnostics) };
}

function serializeCanonicalWiringBody(ir: WiringDiagramDialectIR, indent: string): string[] {
  const kw = ir.keyword && WIRING_DIAGRAM_KEYWORDS.includes(ir.keyword) ? ir.keyword : 'wiringDiagram';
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

  ir.boxes.forEach((b, idx) => {
    const labelPart = b.label !== undefined ? ` ${JSON.stringify(b.label)}` : '';
    const ins = b.inputs.map((p) => `in ${p.name}: ${p.type}`).join(', ');
    const outs = b.outputs.map((p) => `out ${p.name}: ${p.type}`).join(', ');
    const attrPart = formatAttrBlock(ir.meta?.boxAttrs?.[idx]);
    lines.push(`${indent}box ${formatIdentifier(b.id)}${labelPart} (${ins}) -> (${outs})${attrPart}`);
  });

  ir.wires.forEach((w, idx) => {
    const stmt = w.trace ? 'trace' : 'wire';
    const labelPart = w.label !== undefined ? ` ${JSON.stringify(w.label)}` : '';
    const attrPart = formatAttrBlock(ir.meta?.wireAttrs?.[idx]);
    lines.push(`${indent}${stmt} ${w.from} -> ${w.to}${labelPart}${attrPart}`);
  });

  return lines;
}

/** Serialize any `WiringDiagramIR` or `WiringDiagramDialectIR` to lossless, byte-idempotent Mallard text. */
export function serializeWiringDiagram(ir: WiringDiagramDialectIR): string {
  const meta = ir.meta;
  const eol = meta?.eol ?? '\n';
  const trailingNewline = meta ? meta.trailingNewline : true;
  const kw = ir.keyword || 'wiringDiagram';
  const bodyLines =
    meta && wiringSnapshotMatches(ir, meta.snapshot)
      ? meta.rawLines
      : serializeCanonicalWiringBody(ir, meta?.indentUnit ?? '  ');
  return serializeWithEnvelope(ir.envelope, kw, bodyLines, eol, trailingNewline);
}

/** Monoidal tensor product `left ⊗ right` (disjoint parallel composition). */
export function composeParallel(left: WiringDiagramIR, right: WiringDiagramIR): WiringDiagramIR {
  const leftIds = new Set(left.boxes.map((b) => b.id));
  for (const b of right.boxes) {
    if (leftIds.has(b.id)) {
      throw new Error(`Parallel composition collision on box id '${b.id}'`);
    }
  }
  return {
    type: 'wiringDiagram',
    keyword: left.keyword ?? right.keyword ?? 'wiringDiagram',
    boxes: [
      ...left.boxes.map((b) => ({ ...b, inputs: b.inputs.map((p) => ({ ...p })), outputs: b.outputs.map((p) => ({ ...p })) })),
      ...right.boxes.map((b) => ({ ...b, inputs: b.inputs.map((p) => ({ ...p })), outputs: b.outputs.map((p) => ({ ...p })) })),
    ],
    wires: [...left.wires.map((w) => ({ ...w })), ...right.wires.map((w) => ({ ...w }))],
  };
}

/** Monoidal serial composition `left ; right` with explicit or name/type-matched port links. */
export function composeSerial(
  left: WiringDiagramIR,
  right: WiringDiagramIR,
  links?: ReadonlyArray<{ from: string; to: string; label?: string }>,
): WiringDiagramIR {
  const combined = composeParallel(left, right);
  const boxMap = new Map(combined.boxes.map((b) => [b.id, b]));
  const extraWires: WiringWire[] = [];

  if (links) {
    for (const l of links) extraWires.push({ from: l.from, to: l.to, ...(l.label ? { label: l.label } : {}) });
  } else {
    const usedOutputs = new Set(left.wires.map((w) => w.from));
    const usedInputs = new Set(right.wires.map((w) => w.to));
    const freeOuts: Array<{ ref: string; port: WiringPort }> = [];
    for (const b of left.boxes) {
      for (const p of b.outputs) {
        const ref = `${b.id}.${p.name}`;
        if (!usedOutputs.has(ref)) freeOuts.push({ ref, port: p });
      }
    }
    const freeIns: Array<{ ref: string; port: WiringPort }> = [];
    for (const b of right.boxes) {
      for (const p of b.inputs) {
        const ref = `${b.id}.${p.name}`;
        if (!usedInputs.has(ref)) freeIns.push({ ref, port: p });
      }
    }
    const claimedIn = new Set<string>();
    for (const o of freeOuts) {
      const hit = freeIns.find((i) => !claimedIn.has(i.ref) && i.port.name === o.port.name && i.port.type === o.port.type);
      if (hit) {
        claimedIn.add(hit.ref);
        extraWires.push({ from: o.ref, to: hit.ref });
      }
    }
  }

  for (const w of extraWires) {
    const [fb, fp] = w.from.split('.');
    const [tb, tp] = w.to.split('.');
    const outPort = resolvePort(boxMap.get(fb), fp, 'out');
    const inPort = resolvePort(boxMap.get(tb), tp, 'in');
    if (!outPort || !inPort) {
      throw new Error(`E_PORT_UNKNOWN: cannot link ${w.from} -> ${w.to}`);
    }
    if (outPort.type !== inPort.type) {
      throw new Error(`E_PORT_TYPE_MISMATCH: ${w.from} (${outPort.type}) != ${w.to} (${inPort.type})`);
    }
  }
  return { ...combined, wires: [...combined.wires, ...extraWires] };
}

/** Add a typed traced-monoidal feedback wire (`trace: true`) after verifying port existence & type equality. */
export function addTrace(ir: WiringDiagramIR, from: string, to: string, label?: string): WiringDiagramIR {
  const boxMap = new Map(ir.boxes.map((b) => [b.id, b]));
  const [fb, fp] = from.split('.');
  const [tb, tp] = to.split('.');
  const fPort = resolvePort(boxMap.get(fb), fp, 'out');
  const tPort = resolvePort(boxMap.get(tb), tp, 'in');
  if (!fPort || !tPort) throw new Error(`E_PORT_UNKNOWN: invalid trace ${from} -> ${to}`);
  if (fPort.type !== tPort.type) {
    throw new Error(`E_PORT_TYPE_MISMATCH: trace ${from} (${fPort.type}) != ${to} (${tPort.type})`);
  }
  return {
    ...ir,
    wires: [...ir.wires, { from, to, trace: true, ...(label !== undefined ? { label } : {}) }],
  };
}
