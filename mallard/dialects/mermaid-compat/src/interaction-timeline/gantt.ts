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
  GanttClickIR,
  GanttIR,
  GanttTaskIR,
  InteractionStmt,
  InteractionTimelineParseResult,
} from './types.ts';

const VALID_WEEKDAYS = new Set([
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'sunday',
]);
const VALID_WEEKENDS = new Set(['friday', 'saturday']);
const GANTT_TAGS = new Set(['active', 'done', 'crit', 'milestone', 'vert']);

function parseGanttTaskData(
  rawData: string,
  autoId: () => string,
): {
  ok: boolean;
  id: string;
  tags: string[];
  afterIds: string[];
  untilIds: string[];
  start?: string;
  end?: string;
  duration?: string;
} {
  const afterColon = rawData.startsWith(':') ? rawData.slice(1) : rawData;
  const parts = afterColon.split(',').map((p) => p.trim());
  if (parts.length === 0 || (parts.length === 1 && !parts[0])) {
    return { ok: false, id: '', tags: [], afterIds: [], untilIds: [] };
  }
  const tags: string[] = [];
  let idx = 0;
  while (idx < parts.length && GANTT_TAGS.has(parts[idx].toLowerCase())) {
    tags.push(parts[idx].toLowerCase());
    idx++;
  }
  const rest = parts.slice(idx);
  if (rest.length === 0 || rest.some((r) => !r)) {
    return { ok: false, id: '', tags, afterIds: [], untilIds: [] };
  }

  let id = '';
  let start: string | undefined;
  let end: string | undefined;
  let duration: string | undefined;
  const afterIds: string[] = [];
  const untilIds: string[] = [];

  if (rest.length === 1) {
    id = autoId();
    end = rest[0];
  } else if (rest.length === 2) {
    if (/^(?:after|until)\s+/i.test(rest[0]) || /^[\d:-]+/.test(rest[0])) {
      id = autoId();
      start = rest[0];
      end = rest[1];
    } else {
      id = rest[0];
      end = rest[1];
    }
  } else if (rest.length === 3) {
    id = rest[0];
    start = rest[1];
    end = rest[2];
  } else {
    return { ok: false, id: '', tags, afterIds: [], untilIds: [] };
  }

  if (start) {
    const mAfter = /^after\s+(.+)$/i.exec(start);
    if (mAfter) {
      for (const dep of mAfter[1].trim().split(/\s+/)) {
        if (dep) afterIds.push(dep);
      }
    }
  }
  if (end) {
    const mUntil = /^until\s+(.+)$/i.exec(end);
    if (mUntil) {
      for (const dep of mUntil[1].trim().split(/\s+/)) {
        if (dep) untilIds.push(dep);
      }
    } else if (/^\d+(?:\.\d+)?(?:[Mdhmswy]|ms)$/.test(end)) {
      duration = end;
    }
  }
  return { ok: true, id, tags, afterIds, untilIds, start, end, duration };
}

function parseGanttClick(trimmed: string): GanttClickIR | null {
  const mHref = /^click\s+([^\s]+)\s+href\s+"([^"]*)"(?:\s+([^\s]+))?\s*$/i.exec(trimmed);
  if (mHref) {
    return {
      ids: mHref[1].split(',').map((s) => s.trim()).filter(Boolean),
      actionKind: 'href',
      target: mHref[2],
    };
  }
  const mCall = /^click\s+([^\s]+)\s+call\s+([^\s(]+)\(([^)]*)\)\s*$/i.exec(trimmed);
  if (mCall) {
    return {
      ids: mCall[1].split(',').map((s) => s.trim()).filter(Boolean),
      actionKind: 'call',
      target: mCall[2],
      args: mCall[3],
    };
  }
  return null;
}

/** Parse Mermaid `gantt` diagram into structured `GanttIR`. */
export function parseGantt(
  source: string,
  pre?: PreprocessedInteraction,
): InteractionTimelineParseResult<GanttIR> {
  const p = pre ?? preprocessInteractionSource(source);
  const { lines, bodyLineOffset, diagnostics, envelope } = p;
  const leading: InteractionStmt[] = [];
  const hdrIdx = consumeLeadingNonHeader(lines, leading);

  const ir: GanttIR = {
    ...buildBaseIr('gantt', 'gantt', 'gantt', envelope, true),
    excludes: [],
    includes: [],
    sections: [],
    tasks: [],
    clicks: [],
  };

  if (hdrIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Empty gantt diagram', bodyLineOffset));
    ir.statements.push(...leading);
    return { ir, diagnostics };
  }

  const hdr = lines[hdrIdx];
  const hdrStrip = stripTrailingComment(hdr.trimmed);
  if (hdrStrip.code.trim().toLowerCase() !== 'gantt') {
    diagnostics.push(
      makeError(hdr.line, hdr.col, `Invalid gantt header '${hdr.trimmed}'`, bodyLineOffset),
    );
  }
  ir.headerLine = hdr.raw;
  ir.statements.push(...leading);

  let currentSection = '';
  let taskSeq = 0;
  let i = hdrIdx + 1;

  while (i < lines.length) {
    const nextShared = tryConsumeSharedLine(
      lines,
      i,
      bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowTitleColon: false },
    );
    if (nextShared !== -1) {
      i = nextShared;
      continue;
    }

    const cur = lines[i];
    const stripped = stripTrailingComment(cur.raw);
    const code = stripped.code.trim();
    const inlineComment = stripped.comment;

    const settingMatch = /^(dateFormat|axisFormat|tickInterval|excludes|includes|todayMarker|accDescription)\s(.+)$/i.exec(code);
    if (settingMatch) {
      const key = settingMatch[1];
      const lower = key.toLowerCase();
      const tail = settingMatch[2];
      const val = tail.trim();
      if (lower === 'dateformat') ir.dateFormat = tail;
      else if (lower === 'axisformat') ir.axisFormat = tail;
      else if (lower === 'tickinterval') ir.tickInterval = val;
      else if (lower === 'todaymarker') ir.todayMarker = val;
      else if (lower === 'excludes') ir.excludes.push(...tail.trim().split(/[\s,]+/).filter(Boolean));
      else if (lower === 'includes') ir.includes.push(...tail.trim().split(/[\s,]+/).filter(Boolean));
      else if (lower === 'accdescription') ir.accDescr = val;
      ir.statements.push({
        kind: 'ganttSetting',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { key, raw: stripped.code },
      });
      i++;
      continue;
    }

    if (/^(inclusiveEndDates|topAxis)$/i.test(code)) {
      const lower = code.toLowerCase();
      if (lower === 'inclusiveenddates') ir.inclusiveEndDates = true;
      else ir.topAxis = true;
      ir.statements.push({
        kind: 'ganttSetting',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { key: lower, raw: stripped.code },
      });
      i++;
      continue;
    }

    const wdMatch = /^(weekday|weekend)\s+([^\s]+)$/i.exec(code);
    if (wdMatch) {
      const kind = wdMatch[1].toLowerCase();
      const day = wdMatch[2].toLowerCase();
      const valid = kind === 'weekday' ? VALID_WEEKDAYS.has(day) : VALID_WEEKENDS.has(day);
      if (!valid) {
        diagnostics.push(
          makeError(cur.line, cur.col, `Invalid gantt ${kind} '${wdMatch[2]}'`, bodyLineOffset),
        );
      }
      if (kind === 'weekday') ir.weekday = day;
      else ir.weekend = day;
      ir.statements.push({
        kind: 'ganttSetting',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { key: kind, value: day, raw: stripped.code },
      });
      i++;
      continue;
    }

    const secMatch = /^section\s+(.+)$/i.exec(code);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      ir.sections.push(currentSection);
      ir.statements.push({
        kind: 'ganttSection',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { name: currentSection, raw: stripped.code },
      });
      i++;
      continue;
    }

    if (/^click\s+/i.test(code)) {
      const click = parseGanttClick(code);
      if (!click) {
        diagnostics.push(
          makeError(cur.line, cur.col, 'Malformed gantt click statement', bodyLineOffset),
        );
      } else {
        ir.clicks.push(click);
        ir.statements.push({
          kind: 'ganttClick',
          indent: cur.indent,
          ...(inlineComment ? { inlineComment } : {}),
          data: { click, raw: stripped.code },
        });
      }
      i++;
      continue;
    }

    const colonPos = stripped.code.indexOf(':');
    if (colonPos === -1) {
      diagnostics.push(
        makeError(cur.line, cur.col, `Unrecognized gantt statement '${code}'`, bodyLineOffset),
      );
      i++;
      continue;
    }

    const rawTaskPrefix = stripped.code.slice(0, colonPos);
    const rawLabel = rawTaskPrefix.slice(cur.indent.length);
    const rawData = stripped.code.slice(colonPos);
    const parsedData = parseGanttTaskData(rawData, () => `task${++taskSeq}`);
    if (!rawLabel.trim() || !parsedData.ok) {
      diagnostics.push(
        makeError(cur.line, cur.col + Math.max(0, colonPos - cur.indent.length), 'Malformed or empty gantt task specification', bodyLineOffset),
      );
      i++;
      continue;
    }

    const task: GanttTaskIR = {
      id: parsedData.id,
      label: rawLabel.trim(),
      rawLabel,
      rawData,
      section: currentSection,
      tags: parsedData.tags,
      afterIds: parsedData.afterIds,
      untilIds: parsedData.untilIds,
      ...(parsedData.start ? { start: parsedData.start } : {}),
      ...(parsedData.end ? { end: parsedData.end } : {}),
      ...(parsedData.duration ? { duration: parsedData.duration } : {}),
      ...(parsedData.tags.includes('milestone') ? { milestone: true } : {}),
      ...(parsedData.tags.includes('vert') ? { vert: true } : {}),
      ...(parsedData.tags.includes('crit') ? { crit: true } : {}),
      ...(parsedData.tags.includes('done') ? { done: true } : {}),
      ...(parsedData.tags.includes('active') ? { active: true } : {}),
    };
    ir.tasks.push(task);
    ir.nodes.push({
      id: task.id,
      label: task.label,
      attrs: { section: currentSection, tags: task.tags },
    });
    for (const dep of task.afterIds) {
      ir.edges.push({ from: dep, to: task.id, attrs: { kind: 'after' } });
    }
    for (const dep of task.untilIds) {
      ir.edges.push({ from: task.id, to: dep, attrs: { kind: 'until' } });
    }
    ir.statements.push({
      kind: 'ganttTask',
      indent: cur.indent,
      ...(inlineComment ? { inlineComment } : {}),
      data: { task, origLabel: task.label },
    });
    i++;
  }

  return { ir, diagnostics };
}

/** Serialize `GanttIR` back to lossless, byte-idempotent Mermaid `gantt` source. */
export function serializeGantt(ir: GanttIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  for (const stmt of ir.statements) {
    if (!headerEmitted && stmt.kind !== 'comment' && stmt.kind !== 'directive' && stmt.kind !== 'blank') {
      out.push(ir.headerLine || ir.keyword || 'gantt');
      headerEmitted = true;
    }
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
    if (stmt.kind === 'ganttSetting' || stmt.kind === 'ganttSection' || stmt.kind === 'ganttClick') {
      out.push(`${String(stmt.data.raw ?? '')}${tail}`);
      continue;
    }
    if (stmt.kind === 'ganttTask') {
      const t = stmt.data.task as GanttTaskIR;
      const ind = stmt.indent ?? '    ';
      const labelPart = t.label !== stmt.data.origLabel ? `${t.label} ` : t.rawLabel;
      out.push(`${ind}${labelPart}${t.rawData}${tail}`);
    }
  }
  if (!headerEmitted) out.push(ir.headerLine || ir.keyword || 'gantt');
  return serializeWithEnvelope(ir, out);
}
