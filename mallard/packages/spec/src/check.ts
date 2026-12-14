/** Interpreter for the closed, local-reference schema subset used by math and scene. */
type Rule = {
  $ref?: string;
  oneOf?: Rule[];
  enum?: unknown[];
  const?: unknown;
  type?: string;
  properties?: Record<string, Rule>;
  required?: string[];
  minItems?: number;
  maxItems?: number;
  items?: Rule;
  prefixItems?: Rule[];
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  minLength?: number;
  maxLength?: number;
  pattern?: string;
};
const patterns = new WeakMap<Rule, RegExp>();
export function conforms(value: unknown, root: unknown, definitions: unknown, depthLimit = 48): boolean {
  const defs = definitions as Record<string, Rule>;
  let fuel = 1_000_000;
  function check(v: unknown, r: Rule, d: number): boolean {
    if (--fuel < 0 || d > depthLimit || !r) return false;
    if (r.$ref) return check(v, defs[r.$ref.slice(8)], d);
    if (r.oneOf) {
      // The alternatives use disjoint discriminants or required keys.
      for (const branch of r.oneOf) if (check(v, branch, d)) return true;
      return false;
    }
    if ('const' in r) return r.const === v;
    if (r.enum) return r.enum.includes(v);
    switch (r.type) {
      case 'array': {
        if (
          !Array.isArray(v) ||
          v.length > (r.maxItems ?? 65536) ||
          v.length < (r.minItems ?? 0) ||
          Object.getPrototypeOf(v) !== Array.prototype ||
          Reflect.ownKeys(v).length !== v.length + 1
        )
          return false;
        for (let i = 0; i < v.length; i++) {
          const prop = Object.getOwnPropertyDescriptor(v, i);
          if (
            !prop?.enumerable ||
            !('value' in prop) ||
            !check(prop.value, r.prefixItems?.[i] ?? r.items!, d + 1)
          )
            return false;
        }
        return true;
      }
      case 'object': {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
        const proto = Object.getPrototypeOf(v);
        if (proto !== Object.prototype && proto !== null) return false;
        const p = r.properties!;
        for (const key of r.required ?? []) if (!Object.hasOwn(v, key)) return false;
        for (const k of Reflect.ownKeys(v)) {
          if (typeof k !== 'string' || !Object.hasOwn(p, k)) return false;
          const desc = Object.getOwnPropertyDescriptor(v, k)!;
          if (!desc.enumerable || !('value' in desc) || !check(desc.value, p[k], d + 1)) return false;
        }
        return true;
      }
      case 'string': {
        if (typeof v !== 'string' || v.length > 2 * (r.maxLength ?? 65536) || /[\ud800-\udfff]/u.test(v))
          return false;
        const n = [...v].length;
        if (n < (r.minLength ?? 0) || n > (r.maxLength ?? 65536)) return false;
        if (!r.pattern) return true;
        if (!patterns.has(r)) patterns.set(r, new RegExp(r.pattern, 'u'));
        return patterns.get(r)!.test(v);
      }
      case 'integer':
      case 'number':
        return (
          typeof v === 'number' &&
          Number.isFinite(v) &&
          (r.type !== 'integer' || Number.isInteger(v)) &&
          v >= (r.minimum ?? -Infinity) &&
          v <= (r.maximum ?? Infinity) &&
          v > (r.exclusiveMinimum ?? -Infinity)
        );
      case 'boolean':
        return typeof v === 'boolean';
      case 'null':
        return v === null;
      default:
        return false;
    }
  }
  return check(value, root as Rule, 0);
}

export function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value && typeof value === 'object' && !seen.has(value)) {
    seen.add(value);
    for (const child of Object.values(value)) deepFreeze(child, seen);
    Object.freeze(value);
  }
  return value;
}

export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
