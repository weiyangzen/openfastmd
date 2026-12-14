export type ReaderLink =
  | { type: 'anchor'; fragment: string }
  | { type: 'external'; href: string }
  | { type: 'nested'; rawHref: string; parts: string[]; fragment: string }
  | { type: 'blocked' };
const blocked = { type: 'blocked' } as const;
const unsafe = /[\u0000-\u001f\u007f-\u009f\\]/u;
const device = /^(?:con|nul|prn|aux|com[1-9]|lpt[1-9])(?:\.|$)/i;
export function classifyLink(raw: string): ReaderLink {
  if (!raw || raw !== raw.trim() || unsafe.test(raw) || new TextEncoder().encode(raw).length > 4096)
    return blocked;
  try {
    if (/^https:\/\//i.test(raw)) {
      const url = new URL(raw);
      return url.username || url.password ? blocked : { type: 'external', href: url.href };
    }
    const hash = raw.indexOf('#');
    const fragment = hash < 0 ? '' : decodeURIComponent(raw.slice(hash + 1)).normalize();
    if (unsafe.test(fragment)) return blocked;
    if (hash === 0) return { type: 'anchor', fragment };
    const segments = (hash < 0 ? raw : raw.slice(0, hash)).split('/');
    if (segments.length > 128) return blocked;
    const parts: string[] = [];
    for (const segment of segments) {
      const part = decodeURIComponent(segment).normalize();
      if (part !== '.' && part !== '..') {
        if (!part || unsafe.test(part) || /[\/:?#%*"<>|]|[. ]$/u.test(part) || device.test(part))
          return blocked;
      } else if (segment !== part) return blocked;
      parts.push(part);
    }
    if (!/\.md$/i.test(parts.at(-1)!)) return blocked;
    return { type: 'nested', rawHref: raw, parts, fragment };
  } catch {
    return blocked;
  }
}

export function resolveSibling(base: readonly string[], parts: readonly string[]) {
  const path = base.slice(0, -1);
  for (const part of parts) {
    if (part === '..') {
      if (!path.length) throw new Error('Outside the selected folder');
      path.pop();
    } else if (part !== '.') path.push(part);
  }
  return path;
}
