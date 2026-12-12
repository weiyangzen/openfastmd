import type { SidecarInfo } from './types.ts';
import { YAML_NUMBER_RE } from './yaml_flow.ts';

/** Format a scalar value safely for YAML output. */
export function formatYamlScalar(value: unknown): string {
  if (value === null || value === undefined) return 'null';
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'null';
  const s = String(value);
  if (
    s === '' ||
    /^\s|\s$/.test(s) ||
    s === 'true' ||
    s === 'false' ||
    s === 'null' ||
    s === '~' ||
    YAML_NUMBER_RE.test(s) ||
    /^[-?:,\[\]{}#&*!|>'"%@`]/.test(s) ||
    /:(?:\s|$)/.test(s) ||
    /(?:^|\s)#/.test(s) ||
    /[\r\n\t\x00-\x1f\x7f]/.test(s)
  ) {
    return JSON.stringify(s);
  }
  return s;
}

function formatYamlKey(key: string): string {
  return /^[A-Za-z0-9_.-]+$/.test(key) ? key : JSON.stringify(key);
}

function isPrimitive(val: unknown): val is string | number | boolean | null | undefined {
  return val === null || val === undefined || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean';
}

function tryInlineArray(arr: readonly unknown[]): string | null {
  if (arr.length === 0) return '[]';
  if (arr.length > 16 || !arr.every(isPrimitive)) return null;
  const rendered = `[${arr.map((v) => formatYamlScalar(v)).join(', ')}]`;
  return rendered.length <= 80 && !rendered.includes('\n') ? rendered : null;
}

function serializeSeqItem(item: unknown, indentLevel: number): string[] {
  const pad = '  '.repeat(indentLevel);
  if (isPrimitive(item)) {
    return [`${pad}- ${formatYamlScalar(item)}`];
  }
  if (Array.isArray(item)) {
    const inline = tryInlineArray(item);
    if (inline !== null) return [`${pad}- ${inline}`];
    const out = [`${pad}-`];
    for (const sub of item) {
      out.push(...serializeSeqItem(sub, indentLevel + 1));
    }
    return out;
  }
  const obj = item as Record<string, unknown>;
  const keys = Object.keys(obj).filter((sub) => obj[sub] !== undefined);
  if (keys.length === 0) return [`${pad}- {}`];
  const out: string[] = [];
  const firstLines = serializeYamlEntry(keys[0], obj[keys[0]], indentLevel + 1, null);
  out.push(`${pad}- ${firstLines[0].slice((indentLevel + 1) * 2)}`);
  for (let i = 1; i < firstLines.length; i++) out.push(firstLines[i]);
  for (let i = 1; i < keys.length; i++) {
    out.push(...serializeYamlEntry(keys[i], obj[keys[i]], indentLevel + 1, null));
  }
  return out;
}

function serializeMallardObject(
  key: string,
  obj: Record<string, unknown>,
  indentLevel: number,
  sidecarInfo: SidecarInfo | null,
): string[] {
  const pad = '  '.repeat(indentLevel);
  const childPad = '  '.repeat(indentLevel + 1);
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  const hasSidecarKey = Object.hasOwn(obj, 'sidecar') && obj.sidecar !== undefined;
  const needPreserveSidecar = sidecarInfo !== null && (!hasSidecarKey || obj.sidecar === sidecarInfo.value);

  if (keys.length === 0 && !needPreserveSidecar) {
    return [`${pad}${formatYamlKey(key)}: {}`];
  }
  const out = [`${pad}${formatYamlKey(key)}:`];
  if (needPreserveSidecar && !hasSidecarKey) {
    out.push(`${childPad}${sidecarInfo.rawEntry}`);
  }
  for (const sub of keys) {
    if (sub === 'sidecar' && needPreserveSidecar) {
      out.push(`${childPad}${sidecarInfo.rawEntry}`);
    } else {
      out.push(...serializeYamlEntry(sub, obj[sub], indentLevel + 1, null));
    }
  }
  return out;
}

/** Serialize a key-value entry as YAML lines starting at `indentLevel` (2 spaces per level). */
export function serializeYamlEntry(
  key: string,
  value: unknown,
  indentLevel = 0,
  sidecarInfo: SidecarInfo | null = null,
): string[] {
  const pad = '  '.repeat(indentLevel);
  const k = formatYamlKey(key);

  if (key === 'mallard' && value && typeof value === 'object' && !Array.isArray(value)) {
    return serializeMallardObject(key, value as Record<string, unknown>, indentLevel, sidecarInfo);
  }
  if (isPrimitive(value)) {
    return [`${pad}${k}: ${formatYamlScalar(value)}`];
  }
  if (Array.isArray(value)) {
    const inline = tryInlineArray(value);
    if (inline !== null) return [`${pad}${k}: ${inline}`];
    const out = [`${pad}${k}:`];
    for (const item of value) {
      out.push(...serializeSeqItem(item, indentLevel + 1));
    }
    return out;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).filter((sub) => obj[sub] !== undefined);
  if (keys.length === 0) return [`${pad}${k}: {}`];
  const out = [`${pad}${k}:`];
  for (const sub of keys) {
    out.push(...serializeYamlEntry(sub, obj[sub], indentLevel + 1, null));
  }
  return out;
}

/** Serialize a top-level YAML mapping object to lines. */
export function stringifyYaml(
  obj: Record<string, unknown>,
  sidecarInfo: SidecarInfo | null = null,
): string {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  const lines: string[] = [];
  for (const k of keys) {
    lines.push(...serializeYamlEntry(k, obj[k], 0, k === 'mallard' ? sidecarInfo : null));
  }
  return lines.join('\n');
}
