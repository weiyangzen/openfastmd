export type CharClass = 'W' | 'C' | null;

export interface QueryTerms {
  full: string[];
  prefix: string | null;
}

/**
 * Classify a single NFKC-normalized lower-cased character into:
 * - 'W' for ASCII [a-z0-9]
 * - 'C' for CJK/Kana ranges U+3040..30FF, U+3400..4DBF, U+4E00..9FFF
 * - null for all separators
 */
export function classifyChar(ch: string): CharClass {
  const o = ch.codePointAt(0);
  if (o === undefined) {
    return null;
  }
  if ((o >= 0x61 && o <= 0x7a) || (o >= 0x30 && o <= 0x39)) {
    return 'W';
  }
  if (
    (o >= 0x3040 && o <= 0x30ff) ||
    (o >= 0x3400 && o <= 0x4dbf) ||
    (o >= 0x4e00 && o <= 0x9fff)
  ) {
    return 'C';
  }
  return null;
}

/**
 * Tokenize text bit-for-bit per the FastMD cross-language BM25 specification:
 * NFKC + lower-case; maximal [a-z0-9] runs; CJK length-1 chars or overlapping bigrams.
 */
export function tokenize(text: string): string[] {
  const norm = String(text ?? '').normalize('NFKC').toLowerCase();
  const runs: Array<{ kind: 'W' | 'C'; chars: string[] }> = [];
  let cur: string[] = [];
  let kind: CharClass = null;

  for (const ch of norm) {
    const nextKind = classifyChar(ch);
    if (nextKind !== kind && cur.length > 0 && kind !== null) {
      runs.push({ kind, chars: cur });
      cur = [];
    }
    kind = nextKind;
    if (nextKind !== null) {
      cur.push(ch);
    }
  }
  if (cur.length > 0 && kind !== null) {
    runs.push({ kind, chars: cur });
  }

  const tokens: string[] = [];
  for (const run of runs) {
    if (run.kind === 'W' || run.chars.length === 1) {
      tokens.push(run.chars.join(''));
    } else {
      for (let i = 0; i < run.chars.length - 1; i += 1) {
        tokens.push(run.chars[i] + run.chars[i + 1]);
      }
    }
  }
  return tokens;
}

/**
 * Split query text into ordered unique full terms plus an optional trailing ASCII prefix term.
 */
export function analyzeQuery(text: string): QueryTerms {
  const raw = String(text ?? '');
  const norm = raw.normalize('NFKC').toLowerCase();
  const toks = tokenize(raw);
  if (toks.length === 0 || norm.length === 0) {
    return { full: [], prefix: null };
  }

  const chars = Array.from(norm);
  const lastChar = chars[chars.length - 1] ?? '';
  const prefix = classifyChar(lastChar) === 'W' ? toks[toks.length - 1] : null;
  const fullCandidates = prefix !== null ? toks.slice(0, -1) : toks;
  const seen = new Set<string>();
  const full: string[] = [];

  for (const term of fullCandidates) {
    if (!seen.has(term)) {
      seen.add(term);
      full.push(term);
    }
  }

  return { full, prefix };
}
