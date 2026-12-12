import type { ParsedYamlDocument, SidecarInfo, YamlDiagnostic, YamlTopLevelSpan } from './types.ts';
import {
  collectFlowSpan,
  extractFlowSidecarInfo,
  parseYamlFlowValue,
  parseYamlScalar,
  setYamlProp,
  splitYamlKeyValue,
  stripYamlComment,
} from './yaml_flow.ts';

export { parseJson5Value } from './yaml_flow.ts';
export { formatYamlScalar, serializeYamlEntry, stringifyYaml } from './yaml_serialize.ts';

function indentOf(line: string): number {
  let n = 0;
  while (n < line.length && line[n] === ' ') n++;
  return n;
}

function nextContentLine(lines: readonly string[], startIdx: number): number {
  let i = startIdx;
  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (trimmed !== '' && !trimmed.startsWith('#')) return i;
    i++;
  }
  return lines.length;
}

function isSeqLine(trimmed: string): boolean {
  return trimmed === '-' || trimmed.startsWith('- ');
}

function parseBlockScalar(
  lines: readonly string[],
  startIdx: number,
  indicator: string,
  parentIndent: number,
): { value: string; nextIdx: number } {
  const folded = indicator.startsWith('>');
  const chomp = indicator.includes('-') ? 'strip' : indicator.includes('+') ? 'keep' : 'clip';
  let idx = startIdx;
  let contentIndent = -1;
  const collected: string[] = [];

  while (idx < lines.length) {
    const raw = lines[idx];
    if (raw.trim() === '') {
      collected.push('');
      idx++;
      continue;
    }
    const ind = indentOf(raw);
    if (ind <= parentIndent) break;
    if (contentIndent === -1) contentIndent = ind;
    if (ind < contentIndent) break;
    collected.push(raw.slice(contentIndent));
    idx++;
  }

  let end = collected.length;
  if (chomp !== 'keep') {
    while (end > 0 && collected[end - 1] === '') end--;
  }
  const trimmed = collected.slice(0, end);
  let out = folded ? trimmed.join(' ') : trimmed.join('\n');
  if (chomp === 'clip' && trimmed.length > 0 && idx < lines.length) {
    out += '\n';
  }
  return { value: out, nextIdx: idx };
}

/** Parse YAML frontmatter lines into structured data plus top-level line spans and sidecar info. */
export function parseYamlDocument(lines: readonly string[], baseLineNumber = 2): ParsedYamlDocument {
  const diagnostics: YamlDiagnostic[] = [];
  const topSpans: YamlTopLevelSpan[] = [];
  let sidecar: SidecarInfo | null = null;

  const parseValueAt = (
    valuePart: string,
    lineIdx: number,
    keyIndent: number,
    trackSidecar: boolean,
  ): { value: unknown; nextIdx: number } => {
    const noComment = stripYamlComment(valuePart);
    if (
      noComment === '' ||
      noComment === '|' ||
      noComment === '|-' ||
      noComment === '|+' ||
      noComment === '>' ||
      noComment === '>-' ||
      noComment === '>+'
    ) {
      if (noComment.startsWith('|') || noComment.startsWith('>')) {
        return parseBlockScalar(lines, lineIdx + 1, noComment, keyIndent);
      }
      const nextIdx = nextContentLine(lines, lineIdx + 1);
      if (nextIdx >= lines.length) return { value: null, nextIdx: lineIdx + 1 };
      const nextInd = indentOf(lines[nextIdx]);
      const nextTrim = lines[nextIdx].trimStart();
      if (nextInd > keyIndent || (nextInd === keyIndent && isSeqLine(nextTrim))) {
        return parseBlock(nextIdx, nextInd, trackSidecar);
      }
      return { value: null, nextIdx: lineIdx + 1 };
    }

    if (noComment.startsWith('{') || noComment.startsWith('[')) {
      const flow = collectFlowSpan(lines, lineIdx, valuePart);
      if (!flow.closed) {
        diagnostics.push({
          line: baseLineNumber + lineIdx,
          column: indentOf(lines[lineIdx]) + 1,
          message: 'Unclosed YAML flow collection.',
        });
        return { value: null, nextIdx: flow.nextIdx };
      }
      try {
        const val = parseYamlFlowValue(flow.text);
        if (trackSidecar && val && typeof val === 'object' && !Array.isArray(val) && Object.hasOwn(val, 'sidecar')) {
          sidecar = extractFlowSidecarInfo(flow.text, baseLineNumber + lineIdx, (val as Record<string, unknown>).sidecar);
        }
        return { value: val, nextIdx: flow.nextIdx };
      } catch (err) {
        diagnostics.push({
          line: baseLineNumber + lineIdx,
          column: indentOf(lines[lineIdx]) + 1,
          message: err instanceof Error ? err.message : 'Invalid YAML flow value.',
        });
        return { value: null, nextIdx: flow.nextIdx };
      }
    }

    return { value: parseYamlScalar(noComment), nextIdx: lineIdx + 1 };
  };

  const parseSequence = (startIdx: number, seqIndent: number): { value: unknown[]; nextIdx: number } => {
    const arr: unknown[] = [];
    let idx = startIdx;
    while (idx < lines.length) {
      idx = nextContentLine(lines, idx);
      if (idx >= lines.length) break;
      const line = lines[idx];
      const ind = indentOf(line);
      if (ind < seqIndent) break;
      if (ind > seqIndent) {
        diagnostics.push({
          line: baseLineNumber + idx,
          column: ind + 1,
          message: 'Unexpected indentation inside YAML sequence.',
        });
        idx++;
        continue;
      }
      const trimmed = line.slice(ind);
      if (!isSeqLine(trimmed)) break;
      const rest = trimmed.slice(1).trimStart();
      if (stripYamlComment(rest) === '') {
        const childIdx = nextContentLine(lines, idx + 1);
        if (childIdx < lines.length && indentOf(lines[childIdx]) > seqIndent) {
          const child = parseBlock(childIdx, indentOf(lines[childIdx]), false);
          arr.push(child.value);
          idx = child.nextIdx;
        } else {
          arr.push(null);
          idx++;
        }
        continue;
      }

      const kv = splitYamlKeyValue(rest);
      if (kv) {
        const itemIndent = seqIndent + 2;
        const itemObj: Record<string, unknown> = {};
        const firstVal = parseValueAt(kv.valuePart, idx, itemIndent - 1, false);
        setYamlProp(itemObj, kv.key, firstVal.value);
        let nextIdx = firstVal.nextIdx;
        const nextLine = nextContentLine(lines, nextIdx);
        if (nextLine < lines.length && indentOf(lines[nextLine]) > seqIndent && !isSeqLine(lines[nextLine].trimStart())) {
          const restMap = parseMapping(nextLine, indentOf(lines[nextLine]), false, false);
          for (const k of Object.keys(restMap.value)) {
            setYamlProp(itemObj, k, restMap.value[k]);
          }
          nextIdx = restMap.nextIdx;
        }
        arr.push(itemObj);
        idx = nextIdx;
        continue;
      }

      const inlineVal = parseValueAt(rest, idx, seqIndent, false);
      arr.push(inlineVal.value);
      idx = inlineVal.nextIdx;
    }
    return { value: arr, nextIdx: idx };
  };

  const parseMapping = (
    startIdx: number,
    mapIndent: number,
    recordSpans: boolean,
    trackSidecar: boolean,
  ): { value: Record<string, unknown>; nextIdx: number } => {
    const obj: Record<string, unknown> = {};
    let idx = startIdx;
    while (idx < lines.length) {
      idx = nextContentLine(lines, idx);
      if (idx >= lines.length) break;
      const line = lines[idx];
      if (line[0] === '\t' || /^\s*\t/.test(line)) {
        diagnostics.push({
          line: baseLineNumber + idx,
          column: 1,
          message: 'Tab indentation is not allowed in YAML frontmatter.',
        });
        idx++;
        continue;
      }
      const ind = indentOf(line);
      if (ind < mapIndent) break;
      if (ind > mapIndent) {
        diagnostics.push({
          line: baseLineNumber + idx,
          column: ind + 1,
          message: 'Unexpected indentation in YAML mapping.',
        });
        idx++;
        continue;
      }
      const trimmed = line.slice(ind);
      if (isSeqLine(trimmed)) break;
      const kv = splitYamlKeyValue(trimmed);
      if (!kv) {
        diagnostics.push({
          line: baseLineNumber + idx,
          column: ind + 1,
          message: 'Invalid YAML mapping line.',
        });
        idx++;
        continue;
      }
      const entryStart = idx;
      const parsed = parseValueAt(kv.valuePart, idx, mapIndent, recordSpans && kv.key === 'mallard');
      setYamlProp(obj, kv.key, parsed.value);

      if (trackSidecar && kv.key === 'sidecar') {
        sidecar = {
          line: baseLineNumber + entryStart,
          column: ind + 1,
          rawEntry: trimmed.trimEnd(),
          value: parsed.value,
        };
      }

      let entryEnd = parsed.nextIdx;
      if (recordSpans) {
        while (entryEnd > entryStart + 1) {
          const prev = lines[entryEnd - 1];
          const prevTrim = prev.trim();
          if (prevTrim === '' || (prevTrim.startsWith('#') && indentOf(prev) <= mapIndent)) {
            entryEnd--;
          } else {
            break;
          }
        }
        topSpans.push({ key: kv.key, startLine: entryStart, endLine: entryEnd });
      }
      idx = parsed.nextIdx;
    }
    return { value: obj, nextIdx: idx };
  };

  const parseBlock = (
    startIdx: number,
    blockIndent: number,
    trackSidecar: boolean,
  ): { value: unknown; nextIdx: number } => {
    const trimmed = lines[startIdx].trimStart();
    if (isSeqLine(trimmed)) {
      return parseSequence(startIdx, blockIndent);
    }
    return parseMapping(startIdx, blockIndent, false, trackSidecar);
  };

  const first = nextContentLine(lines, 0);
  if (first >= lines.length) {
    return { data: {}, topSpans, sidecar, diagnostics };
  }
  const topIndent = indentOf(lines[first]);
  const root = parseMapping(first, topIndent, true, false);
  if (root.nextIdx < lines.length) {
    const rem = nextContentLine(lines, root.nextIdx);
    if (rem < lines.length) {
      diagnostics.push({
        line: baseLineNumber + rem,
        column: indentOf(lines[rem]) + 1,
        message: 'Unexpected trailing YAML frontmatter content.',
      });
    }
  }
  return { data: root.value, topSpans, sidecar, diagnostics };
}

/** Parse a YAML mapping string directly into an object. */
export function parseYaml(yamlText: string): Record<string, unknown> {
  return parseYamlDocument(yamlText.split(/\r?\n/), 1).data;
}
