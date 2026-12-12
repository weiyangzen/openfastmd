import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic } from '@mallard/spec';
import { parseJson5Value } from './yaml.ts';

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return Boolean(val && typeof val === 'object' && !Array.isArray(val));
}

function mergeInitObjects(
  target: Record<string, unknown>,
  source: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...target };
  for (const key of Object.keys(source)) {
    const srcVal = source[key];
    const dstVal = out[key];
    const nextVal = isPlainRecord(dstVal) && isPlainRecord(srcVal)
      ? mergeInitObjects(dstVal, srcVal)
      : srcVal;
    Object.defineProperty(out, key, {
      value: nextVal,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function advancePos(text: string, startLine: number, startCol: number): { line: number; col: number } {
  let line = startLine;
  let col = startCol;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
  }
  return { line, col };
}

/** Extract and merge all `%%{init: {...}}%%` directives from `body`. */
export function extractInitDirectives(
  body: string,
  baseLine = 1,
): { init: Record<string, unknown> | null; diagnostics: Diagnostic[] } {
  const diagnostics: Diagnostic[] = [];
  let init: Record<string, unknown> | null = null;
  let i = 0;
  let line = baseLine;
  let col = 1;

  while (i < body.length) {
    if (body.startsWith('%%{', i)) {
      const close = body.indexOf('}%%', i + 3);
      if (close !== -1) {
        const inner = body.slice(i + 3, close);
        const match = /^\s*(?:init|initialize)\s*:\s*([\s\S]*)$/i.exec(inner);
        if (match) {
          try {
            const parsed = parseJson5Value(match[1]);
            if (isPlainRecord(parsed)) {
              init = init ? mergeInitObjects(init, parsed) : parsed;
            } else {
              diagnostics.push(
                createDiagnostic(
                  SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
                  'error',
                  line,
                  col,
                  '%%{init: ...}%% payload must be an object.',
                ),
              );
            }
          } catch (err) {
            diagnostics.push(
              createDiagnostic(
                SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
                'error',
                line,
                col,
                `Malformed %%{init: ...}%% directive: ${err instanceof Error ? err.message : String(err)}`,
              ),
            );
          }
        }
        const next = advancePos(body.slice(i, close + 3), line, col);
        i = close + 3;
        line = next.line;
        col = next.col;
        continue;
      }
    }

    if (body.startsWith('%%', i)) {
      const nl = body.indexOf('\n', i);
      i = nl === -1 ? body.length : nl;
      continue;
    }

    if (body[i] === '\n') {
      line++;
      col = 1;
    } else {
      col++;
    }
    i++;
  }

  return { init, diagnostics };
}

function dedentBlockLines(rawLines: readonly string[]): string {
  const lines = rawLines.map((l) => l.replace(/\r$/, ''));
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === '') start++;
  while (end > start && lines[end - 1].trim() === '') end--;
  const slice = lines.slice(start, end);
  if (slice.length === 0) return '';
  let minIndent = Infinity;
  for (const l of slice) {
    if (l.trim() === '') continue;
    const match = /^[ \t]*/.exec(l);
    const len = match ? match[0].length : 0;
    if (len < minIndent) minIndent = len;
  }
  if (!Number.isFinite(minIndent)) minIndent = 0;
  return slice.map((l) => l.slice(minIndent).trimEnd()).join('\n');
}

/** Extract `accTitle:` and `accDescr:` / `accDescr { ... }` from `body`. */
export function extractAccessibilityMetadata(body: string): {
  accTitle: string | null;
  accDescr: string | null;
} {
  let accTitle: string | null = null;
  let accDescr: string | null = null;

  const lines = body.split('\n');
  let inDirective = false;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i].replace(/\r$/, '');
    const trimmed = raw.trim();

    if (inDirective) {
      if (raw.includes('}%%')) inDirective = false;
      continue;
    }
    if (trimmed.startsWith('%%{')) {
      if (!trimmed.includes('}%%', 3)) inDirective = true;
      continue;
    }
    if (trimmed.startsWith('%%')) continue;

    if (accTitle === null) {
      const mTitle = /^\s*accTitle\s*:\s*(.*)$/.exec(raw);
      if (mTitle) {
        accTitle = mTitle[1].trim();
        continue;
      }
    }

    if (accDescr === null) {
      const mDescr = /^\s*accDescr\s*:\s*(.*)$/.exec(raw);
      if (mDescr) {
        accDescr = mDescr[1].trim();
        continue;
      }
      const mBlock = /^\s*accDescr\s*\{(.*)$/.exec(raw);
      if (mBlock) {
        const rest = mBlock[1];
        const closeInline = rest.indexOf('}');
        if (closeInline !== -1) {
          accDescr = rest.slice(0, closeInline).trim();
          continue;
        }
        const collected: string[] = [rest];
        let j = i + 1;
        while (j < lines.length) {
          const nextRaw = lines[j].replace(/\r$/, '');
          const closeIdx = nextRaw.indexOf('}');
          if (closeIdx !== -1) {
            const before = nextRaw.slice(0, closeIdx);
            if (before.trim() !== '') collected.push(before);
            break;
          }
          collected.push(nextRaw);
          j++;
        }
        accDescr = dedentBlockLines(collected);
        i = j;
      }
    }
  }

  return { accTitle, accDescr };
}
