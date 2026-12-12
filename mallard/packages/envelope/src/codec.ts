import { createDiagnostic, extractDiagramKeyword, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic } from '@mallard/spec';
import type { MallardHeaderMeta } from '@mallard/canvas-contract';
import { extractAccessibilityMetadata, extractInitDirectives } from './directives.ts';
import type { DecodedFence, FrontmatterData, SidecarInfo, YamlTopLevelSpan } from './types.ts';
import { parseYamlDocument, serializeYamlEntry, stringifyYaml } from './yaml.ts';

interface FrontmatterSplit {
  hasFrontmatter: boolean;
  eol: '\n' | '\r\n';
  openLine: string;
  yamlLines: string[];
  closeLine: string;
  body: string;
  bodyStartLine: number;
}

interface ParsedRawSnapshot {
  split: FrontmatterSplit;
  frontmatter: FrontmatterData | null;
  mallard: MallardHeaderMeta | null;
  topSpans: YamlTopLevelSpan[];
  sidecar: SidecarInfo | null;
  init: Record<string, unknown> | null;
  accTitle: string | null;
  accDescr: string | null;
  keyword: string | null;
  diagnostics: Diagnostic[];
}

function splitFrontmatter(text: string): FrontmatterSplit {
  const firstNl = text.indexOf('\n');
  const eol: '\n' | '\r\n' = firstNl > 0 && text[firstNl - 1] === '\r' ? '\r\n' : '\n';
  if (firstNl === -1) {
    return {
      hasFrontmatter: false,
      eol,
      openLine: '',
      yamlLines: [],
      closeLine: '',
      body: text,
      bodyStartLine: 1,
    };
  }
  const firstRaw = text.slice(0, firstNl).replace(/\r$/, '');
  if (firstRaw.trim() !== '---') {
    return {
      hasFrontmatter: false,
      eol,
      openLine: '',
      yamlLines: [],
      closeLine: '',
      body: text,
      bodyStartLine: 1,
    };
  }

  const yamlLines: string[] = [];
  let pos = firstNl + 1;
  let lineNum = 2;
  while (pos <= text.length) {
    const nextNl = text.indexOf('\n', pos);
    const lineEnd = nextNl === -1 ? text.length : nextNl;
    const rawLine = text.slice(pos, lineEnd).replace(/\r$/, '');
    if (rawLine.trim() === '---') {
      const bodyStart = nextNl === -1 ? text.length : nextNl + 1;
      return {
        hasFrontmatter: true,
        eol,
        openLine: firstRaw,
        yamlLines,
        closeLine: rawLine,
        body: text.slice(bodyStart),
        bodyStartLine: lineNum + 1,
      };
    }
    yamlLines.push(rawLine);
    if (nextNl === -1) break;
    pos = nextNl + 1;
    lineNum++;
  }

  return {
    hasFrontmatter: false,
    eol,
    openLine: '',
    yamlLines: [],
    closeLine: '',
    body: text,
    bodyStartLine: 1,
  };
}

function deepClone<T>(val: T): T {
  if (val === null || val === undefined || typeof val !== 'object') return val;
  if (Array.isArray(val)) return val.map((item) => deepClone(item)) as unknown as T;
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(val as Record<string, unknown>)) {
    Object.defineProperty(out, key, {
      value: deepClone((val as Record<string, unknown>)[key]),
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out as T;
}

function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((item, i) => deepEqual(item, b[i]));
  }
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA).filter((k) => recA[k] !== undefined);
  const keysB = Object.keys(recB).filter((k) => recB[k] !== undefined);
  if (keysA.length !== keysB.length) return false;
  return keysA.every((k) => Object.hasOwn(recB, k) && deepEqual(recA[k], recB[k]));
}

function parseSnapshot(text: string): ParsedRawSnapshot {
  const split = splitFrontmatter(text);
  const diagnostics: Diagnostic[] = [];
  let frontmatter: FrontmatterData | null = null;
  let mallard: MallardHeaderMeta | null = null;
  let topSpans: YamlTopLevelSpan[] = [];
  let sidecar: SidecarInfo | null = null;

  if (split.hasFrontmatter) {
    const yamlDoc = parseYamlDocument(split.yamlLines, 2);
    frontmatter = yamlDoc.data as FrontmatterData;
    topSpans = yamlDoc.topSpans;
    sidecar = yamlDoc.sidecar;
    for (const d of yamlDoc.diagnostics) {
      diagnostics.push(createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_SYNTAX, 'error', d.line, d.column, d.message));
    }
    const rawMallard = yamlDoc.data.mallard;
    if (rawMallard && typeof rawMallard === 'object' && !Array.isArray(rawMallard)) {
      mallard = rawMallard as MallardHeaderMeta;
    } else if (rawMallard !== undefined) {
      mallard = (rawMallard ?? null) as MallardHeaderMeta | null;
    }
    if (sidecar !== null) {
      diagnostics.push(
        createDiagnostic(
          SPEC_DIAGNOSTIC_CODES.W_SIDECAR_RESERVED,
          'warning',
          sidecar.line,
          sidecar.column,
          'mallard.sidecar is reserved in v1 and preserved verbatim without reading or writing external files.',
        ),
      );
    }
  }

  const initRes = extractInitDirectives(split.body, split.bodyStartLine);
  diagnostics.push(...initRes.diagnostics);
  const acc = extractAccessibilityMetadata(split.body);
  const kw = extractDiagramKeyword(text);

  return {
    split,
    frontmatter,
    mallard,
    topSpans,
    sidecar,
    init: initRes.init,
    accTitle: acc.accTitle,
    accDescr: acc.accDescr,
    keyword: kw || null,
    diagnostics,
  };
}

/** Decode a Mermaid or Mallard fence source into frontmatter, `mallard:`, `init`, `accTitle`/`accDescr`, `keyword`, and `diagnostics`. */
export function decodeFence(text: string): DecodedFence {
  const snap = parseSnapshot(text);
  return {
    frontmatter: deepClone(snap.frontmatter),
    mallard: deepClone(snap.mallard),
    init: deepClone(snap.init),
    accTitle: snap.accTitle,
    accDescr: snap.accDescr,
    keyword: snap.keyword,
    body: snap.split.body,
    diagnostics: deepClone(snap.diagnostics),
    raw: text,
  };
}

function withoutMallard(fm: FrontmatterData | null | undefined): Record<string, unknown> | null {
  if (!fm) return null;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(fm)) {
    if (k === 'mallard' || fm[k] === undefined) continue;
    Object.defineProperty(out, k, {
      value: fm[k],
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return out;
}

function resolveEffectiveMallard(
  decoded: DecodedFence,
  orig: ParsedRawSnapshot,
): MallardHeaderMeta | null {
  const topChanged = !deepEqual(decoded.mallard ?? null, orig.mallard ?? null);
  if (topChanged) return decoded.mallard ?? null;
  const fmMallard = decoded.frontmatter ? (decoded.frontmatter.mallard ?? null) : null;
  if (!deepEqual(fmMallard, orig.mallard ?? null)) return fmMallard;
  return orig.mallard ?? null;
}

function rewriteMallardInSplit(
  split: FrontmatterSplit,
  topSpans: readonly YamlTopLevelSpan[],
  nextMallard: MallardHeaderMeta | null,
  sidecar: SidecarInfo | null,
): string {
  const eol = split.eol;
  const mallardLines =
    nextMallard != null ? serializeYamlEntry('mallard', nextMallard, 0, sidecar) : [];

  if (!split.hasFrontmatter) {
    if (nextMallard == null) return split.body;
    return `---${eol}${mallardLines.join(eol)}${eol}---${eol}${split.body}`;
  }

  const nextYaml = [...split.yamlLines];
  const mallardSpans = topSpans.filter((s) => s.key === 'mallard');

  if (mallardSpans.length > 0) {
    // Replace the last `mallard:` block and remove any earlier duplicates from bottom to top.
    const last = mallardSpans[mallardSpans.length - 1];
    nextYaml.splice(last.startLine, last.endLine - last.startLine, ...mallardLines);
    for (let i = mallardSpans.length - 2; i >= 0; i--) {
      const s = mallardSpans[i];
      nextYaml.splice(s.startLine, s.endLine - s.startLine);
    }
  } else if (nextMallard != null) {
    // Insert right before trailing blank lines so original header lines stay in place.
    let insertAt = nextYaml.length;
    while (insertAt > 0 && nextYaml[insertAt - 1].trim() === '') insertAt--;
    nextYaml.splice(insertAt, 0, ...mallardLines);
  }

  if (nextYaml.every((l) => l.trim() === '')) {
    return split.body;
  }
  const fmText = `${split.openLine}${eol}${nextYaml.join(eol)}${eol}${split.closeLine}`;
  return `${fmText}${eol}${split.body}`;
}

function buildBodyFromScratch(decoded: DecodedFence, baseBody: string, eol: '\n' | '\r\n'): string {
  let body = baseBody;
  const curInit = extractInitDirectives(body, 1).init;
  if (decoded.init != null && !deepEqual(decoded.init, curInit)) {
    const directive = `%%{init: ${JSON.stringify(decoded.init)}}%%`;
    body = body ? `${directive}${eol}${body}` : directive;
  }
  const curAcc = extractAccessibilityMetadata(body);
  const accAdditions: string[] = [];
  if (decoded.accTitle != null && decoded.accTitle !== curAcc.accTitle) {
    accAdditions.push(`  accTitle: ${decoded.accTitle}`);
  }
  if (decoded.accDescr != null && decoded.accDescr !== curAcc.accDescr) {
    if (decoded.accDescr.includes('\n')) {
      accAdditions.push(`  accDescr {${eol}    ${decoded.accDescr.split('\n').join(`${eol}    `)}${eol}  }`);
    } else {
      accAdditions.push(`  accDescr: ${decoded.accDescr}`);
    }
  }
  if (accAdditions.length > 0) {
    const lines = body.split(/\r?\n/);
    const kw = extractDiagramKeyword(body);
    const kwIdx = kw ? lines.findIndex((l) => l.trimStart().startsWith(kw)) : -1;
    if (kwIdx !== -1) {
      lines.splice(kwIdx + 1, 0, ...accAdditions);
      body = lines.join(eol);
    } else {
      body = accAdditions.join(eol) + (body ? `${eol}${body}` : '');
    }
  }
  return body;
}

/**
 * Re-encode a decoded fence. Guarantees `encodeFence(decodeFence(t)) === t` and minimal
 * frontmatter rewriting when only `mallard` changes.
 */
export function encodeFence(decoded: DecodedFence): string {
  if (typeof decoded.raw === 'string') {
    const orig = parseSnapshot(decoded.raw);
    const bodySame = decoded.body === orig.split.body;
    const initSame = deepEqual(decoded.init ?? null, orig.init ?? null);
    const titleSame = (decoded.accTitle ?? null) === orig.accTitle;
    const descrSame = (decoded.accDescr ?? null) === orig.accDescr;
    const nonMallardFmSame = deepEqual(withoutMallard(decoded.frontmatter), withoutMallard(orig.frontmatter));
    const effectiveMallard = resolveEffectiveMallard(decoded, orig);
    const mallardSame = deepEqual(effectiveMallard, orig.mallard ?? null);

    if (bodySame && initSame && titleSame && descrSame && nonMallardFmSame && mallardSame) {
      return decoded.raw;
    }

    const eol = orig.split.eol;
    const nextBody = !bodySame
      ? decoded.body
      : !initSame || !titleSame || !descrSame
        ? buildBodyFromScratch(decoded, orig.split.body, eol)
        : orig.split.body;

    if (nonMallardFmSame) {
      const splitForBody = nextBody === orig.split.body ? orig.split : { ...orig.split, body: nextBody };
      return rewriteMallardInSplit(splitForBody, orig.topSpans, effectiveMallard, orig.sidecar);
    }

    const nextFm = withoutMallard(decoded.frontmatter) ?? {};
    if (effectiveMallard != null) {
      Object.defineProperty(nextFm, 'mallard', {
        value: effectiveMallard,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    const fmStr = stringifyYaml(nextFm, orig.sidecar);
    if (!fmStr) return nextBody;
    return `---${eol}${fmStr.split('\n').join(eol)}${eol}---${eol}${nextBody}`;
  }

  const nextFm = withoutMallard(decoded.frontmatter) ?? {};
  const effectiveMallard = decoded.mallard ?? decoded.frontmatter?.mallard ?? null;
  if (effectiveMallard != null) {
    Object.defineProperty(nextFm, 'mallard', {
      value: effectiveMallard,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  const baseBody = decoded.body ?? (decoded.keyword ? `${decoded.keyword}\n` : '');
  const body = buildBodyFromScratch(decoded, baseBody, '\n');
  const fmStr = stringifyYaml(nextFm, null);
  if (!fmStr) return body;
  return `---\n${fmStr}\n---\n${body}`;
}

/**
 * Strip only the `mallard:` block from fence frontmatter while leaving all other frontmatter keys
 * and the diagram body byte-identical (dropping the entire `---` header when `mallard:` was the only key).
 */
export function stripMallardFrontmatter(text: string): string {
  const split = splitFrontmatter(text);
  if (!split.hasFrontmatter) return text;
  const yamlDoc = parseYamlDocument(split.yamlLines, 2);
  if (!yamlDoc.topSpans.some((s) => s.key === 'mallard')) return text;
  return rewriteMallardInSplit(split, yamlDoc.topSpans, null, null);
}
