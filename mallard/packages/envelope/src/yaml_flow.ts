import type { SidecarInfo } from './types.ts';

export const YAML_NUMBER_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;

export function setYamlProp(obj: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

/** Strip YAML `#` comments outside `'...'` and `"..."` quotes (requires start-of-text or whitespace before `#`). */
export function stripYamlComment(text: string): string {
  let quote: '' | "'" | '"' = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote === "'") {
      if (ch === "'") {
        if (text[i + 1] === "'") {
          i++;
        } else {
          quote = '';
        }
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '\\') {
        i++;
      } else if (ch === '"') {
        quote = '';
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '#' && (i === 0 || text[i - 1] === ' ' || text[i - 1] === '\t')) {
      return text.slice(0, i).trimEnd();
    }
  }
  return text.trimEnd();
}

export function unescapeSingleQuoted(inner: string): string {
  return inner.replace(/''/g, "'");
}

export function unescapeDoubleQuoted(inner: string): string {
  let out = '';
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = inner[++i];
    if (next === undefined) break;
    switch (next) {
      case 'n': out += '\n'; break;
      case 'r': out += '\r'; break;
      case 't': out += '\t'; break;
      case 'b': out += '\b'; break;
      case 'f': out += '\f'; break;
      case '\\': out += '\\'; break;
      case '"': out += '"'; break;
      case '/': out += '/'; break;
      case 'u': {
        const hex = inner.slice(i + 1, i + 5);
        if (/^[0-9a-fA-F]{4}$/.test(hex)) {
          out += String.fromCharCode(parseInt(hex, 16));
          i += 4;
        } else {
          out += 'u';
        }
        break;
      }
      default:
        out += next;
    }
  }
  return out;
}

export function parseYamlScalar(raw: string): unknown {
  const s = raw.trim();
  if (s === '' || s === 'null' || s === '~') return null;
  if (s === 'true') return true;
  if (s === 'false') return false;
  if (s.startsWith("'") && s.endsWith("'") && s.length >= 2) {
    return unescapeSingleQuoted(s.slice(1, -1));
  }
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    return unescapeDoubleQuoted(s.slice(1, -1));
  }
  if (YAML_NUMBER_RE.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) return n;
  }
  return s;
}

export function splitYamlKeyValue(trimmed: string): { key: string; valuePart: string } | null {
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  if (trimmed[0] === "'" || trimmed[0] === '"') {
    const q = trimmed[0];
    let i = 1;
    while (i < trimmed.length) {
      if (q === "'" && trimmed[i] === "'") {
        if (trimmed[i + 1] === "'") {
          i += 2;
          continue;
        }
        break;
      }
      if (q === '"' && trimmed[i] === '"') break;
      if (q === '"' && trimmed[i] === '\\') i++;
      i++;
    }
    if (i >= trimmed.length) return null;
    const rawKey = trimmed.slice(0, i + 1);
    let j = i + 1;
    while (j < trimmed.length && (trimmed[j] === ' ' || trimmed[j] === '\t')) j++;
    if (trimmed[j] !== ':') return null;
    if (j + 1 < trimmed.length && trimmed[j + 1] !== ' ' && trimmed[j + 1] !== '\t') return null;
    const key = q === "'" ? unescapeSingleQuoted(rawKey.slice(1, -1)) : unescapeDoubleQuoted(rawKey.slice(1, -1));
    return { key, valuePart: trimmed.slice(j + 1).trimStart() };
  }

  if (trimmed === '-' || trimmed.startsWith('- ')) return null;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === ':' && (i + 1 === trimmed.length || trimmed[i + 1] === ' ' || trimmed[i + 1] === '\t')) {
      const key = trimmed.slice(0, i).trim();
      if (!key) return null;
      return { key, valuePart: trimmed.slice(i + 1).trimStart() };
    }
  }
  return null;
}

class FlowParser {
  private readonly src: string;
  private readonly json5: boolean;
  private pos = 0;

  constructor(src: string, json5 = false) {
    this.src = src;
    this.json5 = json5;
  }

  private skipWsAndComments(): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
        this.pos++;
        continue;
      }
      if (
        !this.json5 &&
        ch === '#' &&
        (this.pos === 0 || ' \t\n\r,[{:'.includes(this.src[this.pos - 1]))
      ) {
        while (this.pos < this.src.length && this.src[this.pos] !== '\n') this.pos++;
        continue;
      }
      if (this.json5 && ch === '/' && this.src[this.pos + 1] === '/') {
        this.pos += 2;
        while (this.pos < this.src.length && this.src[this.pos] !== '\n') this.pos++;
        continue;
      }
      if (this.json5 && ch === '/' && this.src[this.pos + 1] === '*') {
        const close = this.src.indexOf('*/', this.pos + 2);
        if (close === -1) throw new Error('Unterminated block comment');
        this.pos = close + 2;
        continue;
      }
      break;
    }
  }

  parseRoot(): unknown {
    this.skipWsAndComments();
    const val = this.parseValue(false);
    this.skipWsAndComments();
    if (this.pos < this.src.length) {
      throw new Error(`Unexpected trailing character "${this.src[this.pos]}"`);
    }
    return val;
  }

  private parseValue(inCollection: boolean): unknown {
    this.skipWsAndComments();
    if (this.pos >= this.src.length) {
      throw new Error('Unexpected end of flow value');
    }
    const ch = this.src[this.pos];
    if (ch === '{') return this.parseObject();
    if (ch === '[') return this.parseArray();
    if (ch === "'") return this.parseSingleQuoted();
    if (ch === '"') return this.parseDoubleQuoted();
    return this.parseUnquotedScalar(inCollection);
  }

  private parseSingleQuoted(): string {
    this.pos++;
    const start = this.pos;
    while (this.pos < this.src.length) {
      if (this.src[this.pos] === "'") {
        if (this.src[this.pos + 1] === "'") {
          this.pos += 2;
          continue;
        }
        const out = unescapeSingleQuoted(this.src.slice(start, this.pos));
        this.pos++;
        return out;
      }
      this.pos++;
    }
    throw new Error('Unterminated single-quoted string');
  }

  private parseDoubleQuoted(): string {
    this.pos++;
    const start = this.pos;
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === '\\') {
        this.pos += 2;
        continue;
      }
      if (ch === '"') {
        const out = unescapeDoubleQuoted(this.src.slice(start, this.pos));
        this.pos++;
        return out;
      }
      this.pos++;
    }
    throw new Error('Unterminated double-quoted string');
  }

  private parseUnquotedScalar(inCollection: boolean): unknown {
    const start = this.pos;
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (ch === '\n' || ch === '\r') break;
      if (inCollection && (ch === ',' || ch === ']' || ch === '}')) break;
      if (!this.json5 && ch === '#' && this.pos > start && (this.src[this.pos - 1] === ' ' || this.src[this.pos - 1] === '\t')) {
        break;
      }
      this.pos++;
    }
    const raw = this.src.slice(start, this.pos).trim();
    if (raw === '') throw new Error('Expected value');
    return parseYamlScalar(raw);
  }

  private parseArray(): unknown[] {
    this.pos++;
    const arr: unknown[] = [];
    this.skipWsAndComments();
    if (this.src[this.pos] === ']') {
      this.pos++;
      return arr;
    }
    while (this.pos < this.src.length) {
      arr.push(this.parseValue(true));
      this.skipWsAndComments();
      const ch = this.src[this.pos];
      if (ch === ',') {
        this.pos++;
        this.skipWsAndComments();
        if (this.src[this.pos] === ']') {
          this.pos++;
          return arr;
        }
        continue;
      }
      if (ch === ']') {
        this.pos++;
        return arr;
      }
      throw new Error(`Expected ',' or ']' in array`);
    }
    throw new Error(`Unterminated '['`);
  }

  private parseObjectKey(): string {
    this.skipWsAndComments();
    const start = this.pos;
    const ch = this.src[this.pos];
    if (ch === "'") return this.parseSingleQuoted();
    if (ch === '"') return this.parseDoubleQuoted();
    while (this.pos < this.src.length) {
      const c = this.src[this.pos];
      if (c === ':' || c === ',' || c === '}' || c === '\n' || c === '\r') break;
      this.pos++;
    }
    const key = this.src.slice(start, this.pos).trim();
    if (!key) throw new Error('Expected object key');
    return key;
  }

  private parseObject(): Record<string, unknown> {
    this.pos++;
    const obj: Record<string, unknown> = {};
    this.skipWsAndComments();
    if (this.src[this.pos] === '}') {
      this.pos++;
      return obj;
    }
    while (this.pos < this.src.length) {
      const key = this.parseObjectKey();
      this.skipWsAndComments();
      if (this.src[this.pos] !== ':') {
        throw new Error(`Expected ':' after key "${key}"`);
      }
      this.pos++;
      const val = this.parseValue(true);
      setYamlProp(obj, key, val);
      this.skipWsAndComments();
      const ch = this.src[this.pos];
      if (ch === ',') {
        this.pos++;
        this.skipWsAndComments();
        if (this.src[this.pos] === '}') {
          this.pos++;
          return obj;
        }
        continue;
      }
      if (ch === '}') {
        this.pos++;
        return obj;
      }
      throw new Error(`Expected ',' or '}' in object`);
    }
    throw new Error(`Unterminated '{'`);
  }
}

/** Parse a YAML inline flow value (`{...}` or `[...]`). */
export function parseYamlFlowValue(src: string): unknown {
  return new FlowParser(src, false).parseRoot();
}

/** Parse a JSON5-tolerant expression (used for `%%{init: ...}%%` directives). */
export function parseJson5Value(src: string): unknown {
  return new FlowParser(src, true).parseRoot();
}

export function collectFlowSpan(
  lines: readonly string[],
  startIdx: number,
  initial: string,
): { text: string; nextIdx: number; closed: boolean } {
  const parts = [initial];
  let idx = startIdx;
  let depth = 0;
  let quote: '' | "'" | '"' = '';

  const scan = (segment: string) => {
    for (let i = 0; i < segment.length; i++) {
      const ch = segment[i];
      if (quote === "'") {
        if (ch === "'") {
          if (segment[i + 1] === "'") i++;
          else quote = '';
        }
        continue;
      }
      if (quote === '"') {
        if (ch === '\\') i++;
        else if (ch === '"') quote = '';
        continue;
      }
      if (ch === "'" || ch === '"') {
        quote = ch;
      } else if (ch === '#' && (i === 0 || segment[i - 1] === ' ' || segment[i - 1] === '\t')) {
        break;
      } else if (ch === '{' || ch === '[') {
        depth++;
      } else if (ch === '}' || ch === ']') {
        depth--;
      }
    }
  };

  scan(initial);
  while (depth > 0 && idx + 1 < lines.length) {
    idx++;
    parts.push(lines[idx]);
    scan(lines[idx]);
  }
  return { text: parts.join('\n'), nextIdx: idx + 1, closed: depth === 0 };
}

export function extractFlowSidecarInfo(
  flowText: string,
  startLine: number,
  sidecarVal: unknown,
): SidecarInfo | null {
  const m = /(?:^|[{,\s])((?:"sidecar"|'sidecar'|sidecar)\s*:\s*)/.exec(flowText);
  if (!m) return null;
  const keyOffset = m.index + m[0].indexOf(m[1]);
  const before = flowText.slice(0, keyOffset).split('\n');
  const line = startLine + before.length - 1;
  const column = before[before.length - 1].length + 1;

  let i = keyOffset + m[1].length;
  let quote: '' | "'" | '"' = '';
  let depth = 0;
  while (i < flowText.length) {
    const ch = flowText[i];
    if (quote === "'") {
      if (ch === "'" && flowText[i + 1] === "'") i += 2;
      else {
        if (ch === "'") quote = '';
        i++;
      }
      continue;
    }
    if (quote === '"') {
      if (ch === '\\') i += 2;
      else {
        if (ch === '"') quote = '';
        i++;
      }
      continue;
    }
    if (ch === "'" || ch === '"') quote = ch;
    else if (ch === '{' || ch === '[') depth++;
    else if ((ch === '}' || ch === ']') && depth > 0) depth--;
    else if ((ch === ',' || ch === '}') && depth === 0) break;
    i++;
  }
  const rawEntry = flowText.slice(keyOffset, i).trim();
  return { line, column, rawEntry, value: sidecarVal };
}
