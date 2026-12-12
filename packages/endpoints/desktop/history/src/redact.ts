const PERSONAL_UNIX_PREFIX = new RegExp('^/(?:' + 'Users|' + 'home)/[^/]+(?:/|$)', 'i');
const PERSONAL_UNIX_ANY = new RegExp('/(?:' + 'Users|' + 'home)/[^/]+(?:/|$)', 'gi');
const WINDOWS_USER_PREFIX = new RegExp('^[A-Za-z]:/(?:' + 'Users|' + 'home)/[^/]+(?:/|$)', 'i');
const WINDOWS_USER_ANY = new RegExp('[A-Za-z]:/(?:' + 'Users|' + 'home)/[^/]+(?:/|$)', 'gi');
const DRIVE_PREFIX = /^[A-Za-z]:\//;

/**
 * Strip personal home directories, drive letters, and leading slashes so paths
 * in history entries and diagnostics remain strictly relative/redacted.
 */
export function redactPath(rawPath: string | null | undefined, fallback = 'untitled.md'): string {
  const normalized = String(rawPath ?? '')
    .replaceAll('\r', ' ')
    .replaceAll('\n', ' ')
    .replaceAll('\\', '/')
    .trim();

  if (!normalized) {
    return fallback;
  }

  let out = normalized
    .replace(WINDOWS_USER_PREFIX, '')
    .replace(WINDOWS_USER_ANY, '')
    .replace(PERSONAL_UNIX_PREFIX, '')
    .replace(PERSONAL_UNIX_ANY, '')
    .replace(DRIVE_PREFIX, '')
    .replace(/^\/+/, '');

  if (!out) {
    const tail = normalized.split('/').filter(Boolean).pop() ?? '';
    out = tail.replace(DRIVE_PREFIX, '').replace(/^\/+/, '');
  }

  return out || fallback;
}

/**
 * Extract a clean single-line display name without directory prefixes.
 */
export function safeDisplayName(
  rawName: string | null | undefined,
  fallbackPath?: string | null,
): string {
  const cleaned = String(rawName ?? '')
    .replace(/[\r\n\t]+/g, ' ')
    .trim();
  const leaf = cleaned.split(/[\\/]/).filter(Boolean).pop() ?? '';
  const stripped = leaf.replace(/^[A-Za-z]:/, '').trim();
  if (stripped.length > 0) {
    return stripped;
  }
  const redactedFallback = redactPath(fallbackPath, 'untitled.md');
  return redactedFallback.split('/').filter(Boolean).pop() ?? 'untitled.md';
}

/**
 * Check whether an identifier looks like an absolute or home-bearing filesystem path.
 */
export function containsSensitivePath(value: string): boolean {
  const text = String(value ?? '');
  return (
    /^(?:[A-Za-z]:[\\/]|[\\/])/.test(text) ||
    new RegExp('/(?:' + 'Users|' + 'home)/|[A-Za-z]:\\\\', 'i').test(text)
  );
}
