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
  TimelineIR,
  TimelinePeriodIR,
} from './types.ts';

function splitTimelineColonParts(code: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < code.length; i++) {
    if (code[i] === ':' && (i + 1 >= code.length || /\s/.test(code[i + 1]))) {
      parts.push(code.slice(start, i));
      start = i + 1;
      if (code[start] === ' ') start++;
    }
  }
  parts.push(code.slice(start));
  return parts;
}

/** Parse Mermaid `timeline` diagram into structured `TimelineIR`. */
export function parseTimeline(
  source: string,
  pre?: PreprocessedInteraction,
): InteractionTimelineParseResult<TimelineIR> {
  const p = pre ?? preprocessInteractionSource(source);
  const { lines, bodyLineOffset, diagnostics, envelope } = p;
  const leading: InteractionStmt[] = [];
  const hdrIdx = consumeLeadingNonHeader(lines, leading);

  const ir: TimelineIR = {
    ...buildBaseIr('timeline', 'timeline', 'timeline', envelope, true),
    direction: 'LR',
    sections: [],
    periods: [],
  };

  if (hdrIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Empty timeline diagram', bodyLineOffset));
    ir.statements.push(...leading);
    return { ir, diagnostics };
  }

  const hdr = lines[hdrIdx];
  const hdrStrip = stripTrailingComment(hdr.trimmed);
  const hdrMatch = /^timeline(?:\s+(LR|TD))?$/i.exec(hdrStrip.code.trim());
  if (!hdrMatch) {
    diagnostics.push(
      makeError(hdr.line, hdr.col, `Invalid timeline header '${hdr.trimmed}'`, bodyLineOffset),
    );
  } else if (hdrMatch[1]) {
    ir.direction = hdrMatch[1].toUpperCase();
  }
  ir.headerLine = hdr.raw;
  ir.statements.push(...leading);

  let currentSection = '';
  let lastPeriod: TimelinePeriodIR | null = null;
  let periodSeq = 0;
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

    const secMatch = /^section\s+([^:\n]+)$/i.exec(code);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      ir.sections.push(currentSection);
      lastPeriod = null;
      ir.statements.push({
        kind: 'timelineSection',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { name: currentSection, raw: stripped.code },
      });
      i++;
      continue;
    }

    const bodyPart = stripped.code.slice(cur.indent.length);
    if (bodyPart.startsWith(':')) {
      if (!lastPeriod) {
        diagnostics.push(
          makeError(cur.line, cur.col, 'Timeline continuation event has no preceding period', bodyLineOffset),
        );
        i++;
        continue;
      }
      const contRaw = bodyPart.startsWith(': ') ? bodyPart.slice(2) : bodyPart.slice(1);
      const contParts = splitTimelineColonParts(contRaw);
      lastPeriod.rawEvents.push(...contParts);
      lastPeriod.events.push(...contParts.map((s) => s.trim()));
      ir.statements.push({
        kind: 'timelinePeriod',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { continuation: true, rawLine: bodyPart },
      });
      i++;
      continue;
    }

    const colonIdx = bodyPart.search(/:(?:\s|$)/);
    if (colonIdx === -1) {
      const pText = bodyPart.trim();
      if (!pText) {
        i++;
        continue;
      }
      const period: TimelinePeriodIR = {
        section: currentSection,
        period: pText,
        rawPeriod: bodyPart,
        events: [],
        rawEvents: [],
      };
      ir.periods.push(period);
      lastPeriod = period;
      ir.nodes.push({ id: `period_${++periodSeq}`, label: pText, attrs: { section: currentSection } });
      ir.statements.push({
        kind: 'timelinePeriod',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { continuation: false, rawLine: bodyPart, period },
      });
      i++;
      continue;
    }

    const rawPeriod = bodyPart.slice(0, colonIdx);
    const afterFirst = bodyPart.slice(colonIdx + 1);
    const evSlice = afterFirst.startsWith(' ') ? afterFirst.slice(1) : afterFirst;
    const rawEvents = splitTimelineColonParts(evSlice);
    const period: TimelinePeriodIR = {
      section: currentSection,
      period: rawPeriod.trim(),
      rawPeriod,
      events: rawEvents.map((e) => e.trim()),
      rawEvents,
    };
    ir.periods.push(period);
    lastPeriod = period;
    ir.nodes.push({
      id: `period_${++periodSeq}`,
      label: period.period,
      attrs: { section: currentSection, events: period.events },
    });
    ir.statements.push({
      kind: 'timelinePeriod',
      indent: cur.indent,
      ...(inlineComment ? { inlineComment } : {}),
      data: { continuation: false, rawLine: bodyPart, period },
    });
    i++;
  }

  return { ir, diagnostics };
}

/** Serialize `TimelineIR` back to lossless, byte-idempotent Mermaid `timeline` source. */
export function serializeTimeline(ir: TimelineIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  for (const stmt of ir.statements) {
    if (!headerEmitted && stmt.kind !== 'comment' && stmt.kind !== 'directive' && stmt.kind !== 'blank') {
      out.push(ir.headerLine || ir.keyword || 'timeline');
      headerEmitted = true;
    }
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
    if (stmt.kind === 'timelineSection') {
      out.push(`${String(stmt.data.raw ?? '')}${tail}`);
      continue;
    }
    if (stmt.kind === 'timelinePeriod') {
      const ind = stmt.indent ?? '    ';
      out.push(`${ind}${String(stmt.data.rawLine ?? '')}${tail}`);
    }
  }
  if (!headerEmitted) out.push(ir.headerLine || ir.keyword || 'timeline');
  return serializeWithEnvelope(ir, out);
}
