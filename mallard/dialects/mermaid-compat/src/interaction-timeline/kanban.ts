import type { Diagnostic } from '@mallard/spec';
import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  preprocessInteractionSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
  tryConsumeSharedLine,
} from './shared.ts';
import type { PreprocessedInteraction } from './shared.ts';
import type {
  InteractionStmt,
  InteractionTimelineParseResult,
  KanbanIR,
  KanbanItemIR,
  KanbanSectionIR,
} from './types.ts';

function parseKanbanMeta(
  rawInner: string,
  line: number,
  col: number,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): Record<string, string> {
  const meta: Record<string, string> = {};
  const entries: string[] = [];
  let cur = '';
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < rawInner.length; i++) {
    const ch = rawInner[i];
    if (ch === '\\' && i + 1 < rawInner.length) {
      cur += ch + rawInner[i + 1];
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble && (ch === ',' || ch === '\n')) {
      if (cur.trim()) entries.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) entries.push(cur.trim());

  for (const entry of entries) {
    const colon = entry.indexOf(':');
    if (colon === -1) {
      diagnostics.push(makeError(line, col, `Malformed kanban metadata entry '${entry}'`, bodyLineOffset));
      continue;
    }
    const key = entry.slice(0, colon).trim();
    let val = entry.slice(colon + 1).trim();
    if (
      (val.startsWith("'") && val.endsWith("'")) ||
      (val.startsWith('"') && val.endsWith('"'))
    ) {
      val = val.slice(1, -1);
    }
    if (key === 'shape' && (val !== val.toLowerCase() || val.includes('_'))) {
      diagnostics.push(
        makeError(line, col, `Invalid kanban shape '${val}' (must be lowercase without '_')`, bodyLineOffset),
      );
    }
    meta[key] = val;
  }
  return meta;
}

const SHAPE_PAIRS: ReadonlyArray<{ open: string; close: string; shape: string }> = [
  { open: '((', close: '))', shape: 'circle' },
  { open: '{{', close: '}}', shape: 'hexagon' },
  { open: '))', close: '((', shape: 'bang' },
  { open: '[', close: ']', shape: 'rect' },
  { open: '(', close: ')', shape: 'rounded-rect' },
  { open: ')', close: '(', shape: 'cloud' },
];

function stripShapeLabel(raw: string): string {
  const t = raw.trim();
  if (t.startsWith('"`') && t.endsWith('`"') && t.length >= 4) return t.slice(2, -2);
  if (t.startsWith('"') && t.endsWith('"') && t.length >= 2) return t.slice(1, -1);
  return t;
}

function parseKanbanNodeHead(
  headText: string,
  line: number,
  col: number,
  bodyLineOffset: number,
  diagnostics: Diagnostic[],
): { id: string; label: string; shape: string } {
  const trimmed = headText.trim();
  let bestIdx = -1;
  let bestPair: (typeof SHAPE_PAIRS)[number] | null = null;

  for (const pair of SHAPE_PAIRS) {
    const idx = trimmed.indexOf(pair.open);
    if (idx !== -1 && (bestIdx === -1 || idx < bestIdx)) {
      bestIdx = idx;
      bestPair = pair;
    }
  }

  if (!bestPair || bestIdx === -1) {
    return { id: trimmed, label: trimmed, shape: 'no-border' };
  }

  const closeIdx = trimmed.lastIndexOf(bestPair.close);
  if (closeIdx <= bestIdx + bestPair.open.length - 1) {
    diagnostics.push(
      makeError(line, col, `Unclosed shape delimiter '${bestPair.open}' in kanban node`, bodyLineOffset),
    );
    return { id: trimmed.slice(0, bestIdx).trim() || trimmed, label: trimmed, shape: bestPair.shape };
  }

  const rawId = trimmed.slice(0, bestIdx).trim();
  const inner = stripShapeLabel(trimmed.slice(bestIdx + bestPair.open.length, closeIdx));
  return {
    id: rawId || inner,
    label: inner,
    shape: bestPair.shape,
  };
}

/** Parse Mermaid `kanban` diagram into structured `KanbanIR`. */
export function parseKanban(
  source: string,
  pre?: PreprocessedInteraction,
): InteractionTimelineParseResult<KanbanIR> {
  const p = pre ?? preprocessInteractionSource(source);
  const { lines, bodyLineOffset, diagnostics, envelope } = p;
  const leading: InteractionStmt[] = [];
  const hdrIdx = consumeLeadingNonHeader(lines, leading);

  const ir: KanbanIR = {
    ...buildBaseIr('kanban', 'kanban', 'kanban', envelope, true),
    sections: [],
    items: [],
  };

  if (hdrIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Empty kanban diagram', bodyLineOffset));
    ir.statements.push(...leading);
    return { ir, diagnostics };
  }

  const hdr = lines[hdrIdx];
  const hdrStrip = stripTrailingComment(hdr.trimmed);
  if (hdrStrip.code.trim().toLowerCase() !== 'kanban') {
    diagnostics.push(
      makeError(hdr.line, hdr.col, `Invalid kanban header '${hdr.trimmed}'`, bodyLineOffset),
    );
  }
  ir.headerLine = hdr.raw;
  ir.statements.push(...leading);

  let sectionLevel: number | null = null;
  let lastSection: KanbanSectionIR | null = null;
  let autoCnt = 0;
  let i = hdrIdx + 1;

  while (i < lines.length) {
    const nextShared = tryConsumeSharedLine(
      lines,
      i,
      bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: false },
    );
    if (nextShared !== -1) {
      i = nextShared;
      continue;
    }

    const cur = lines[i];
    const startLine = cur.line;
    const startCol = cur.col;
    const level = cur.indent.length;
    const rawBlockLines = [cur.raw];
    let combined = cur.raw;

    const atIdx = cur.raw.indexOf('@{');
    if (atIdx !== -1 && !cur.raw.slice(atIdx).includes('}')) {
      i++;
      while (i < lines.length) {
        rawBlockLines.push(lines[i].raw);
        combined += '\n' + lines[i].raw;
        if (lines[i].raw.includes('}')) {
          i++;
          break;
        }
        i++;
      }
      if (!combined.includes('}')) {
        diagnostics.push(
          makeError(startLine, startCol, 'Unclosed @{ ... } kanban metadata block', bodyLineOffset),
        );
      }
    } else {
      i++;
    }

    const stripped = stripTrailingComment(combined);
    const inlineComment = stripped.comment;
    let bodyPart = stripped.code.slice(level);

    let metaRaw: string | undefined;
    let metaProps: Record<string, string> = {};
    const metaPos = bodyPart.indexOf('@{');
    if (metaPos !== -1) {
      const closePos = bodyPart.lastIndexOf('}');
      if (closePos === -1) {
        diagnostics.push(
          makeError(startLine, startCol, 'Unclosed @{ ... } kanban metadata block', bodyLineOffset),
        );
      } else {
        metaRaw = bodyPart.slice(metaPos + 2, closePos);
        metaProps = parseKanbanMeta(metaRaw, startLine, startCol, bodyLineOffset, diagnostics);
        bodyPart = (bodyPart.slice(0, metaPos) + bodyPart.slice(closePos + 1)).trim();
      }
    }

    let cssClasses: string | undefined;
    const clsMatch = /\s*:::\s*([^\s]+)\s*$/.exec(bodyPart);
    if (clsMatch) {
      cssClasses = clsMatch[1];
      bodyPart = bodyPart.slice(0, clsMatch.index).trim();
    }

    let icon: string | undefined;
    const iconMatch = /\s*::icon\(([^)]*)\)\s*$/.exec(bodyPart);
    if (iconMatch) {
      icon = iconMatch[1].trim();
      bodyPart = bodyPart.slice(0, iconMatch.index).trim();
    }

    const parsed = parseKanbanNodeHead(bodyPart, startLine, startCol, bodyLineOffset, diagnostics);
    const id = parsed.id || `kbn${autoCnt++}`;
    const label = metaProps.label ?? parsed.label;

    if (sectionLevel === null) {
      sectionLevel = level;
    } else if (level < sectionLevel) {
      diagnostics.push(
        makeError(
          startLine,
          startCol,
          `Items without section detected, found section ('${label}')`,
          bodyLineOffset,
        ),
      );
      continue;
    }

    if (level === sectionLevel) {
      const sec: KanbanSectionIR = {
        id,
        label,
        level,
        shape: parsed.shape,
        rawLine: rawBlockLines.join('\n'),
      };
      ir.sections.push(sec);
      lastSection = sec;
      ir.statements.push({
        kind: 'kanbanSection',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { section: sec, rawLines: rawBlockLines },
      });
    } else {
      const sectionId = lastSection?.id ?? '';
      const item: KanbanItemIR = {
        id,
        label,
        sectionId,
        level,
        shape: metaProps.shape ?? parsed.shape,
        ...(metaProps.ticket ? { ticket: metaProps.ticket } : {}),
        ...(metaProps.assigned ? { assigned: metaProps.assigned } : {}),
        ...(metaProps.priority ? { priority: metaProps.priority } : {}),
        ...(icon ?? metaProps.icon ? { icon: icon ?? metaProps.icon } : {}),
        ...(cssClasses ? { cssClasses } : {}),
        ...(metaRaw !== undefined ? { metaRaw } : {}),
        rawLine: rawBlockLines.join('\n'),
      };
      ir.items.push(item);
      ir.nodes.push({
        id: item.id,
        label: item.label,
        attrs: {
          sectionId,
          ...(item.ticket ? { ticket: item.ticket } : {}),
          ...(item.assigned ? { assigned: item.assigned } : {}),
          ...(item.priority ? { priority: item.priority } : {}),
        },
      });
      ir.statements.push({
        kind: 'kanbanItem',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { item, rawLines: rawBlockLines },
      });
    }
  }

  return { ir, diagnostics };
}

/** Serialize `KanbanIR` back to lossless, byte-idempotent Mermaid `kanban` source. */
export function serializeKanban(ir: KanbanIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  for (const stmt of ir.statements) {
    if (!headerEmitted && stmt.kind !== 'comment' && stmt.kind !== 'directive' && stmt.kind !== 'blank') {
      out.push(ir.headerLine || ir.keyword || 'kanban');
      headerEmitted = true;
    }
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    if (stmt.kind === 'kanbanSection' || stmt.kind === 'kanbanItem') {
      const rawLines = stmt.data.rawLines as string[] | undefined;
      if (rawLines && rawLines.length > 0) {
        out.push(...rawLines);
      }
    }
  }
  if (!headerEmitted) out.push(ir.headerLine || ir.keyword || 'kanban');
  return serializeWithEnvelope(ir, out);
}
