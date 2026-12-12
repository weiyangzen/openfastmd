export interface CspCheckResult {
  ok: boolean;
  violations: string[];
}

/**
 * Shared strict offline Content-Security-Policy for the FastMD preview shell across all hosts.
 * Uses `default-src 'none'` so effective `connect-src`, `frame-src`, `object-src`, and `worker-src`
 * default to `'none'`, disallowing all network access, remote resources, and inline/eval scripts.
 */
export const OFFLINE_CSP =
  "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: fastmd-local:; media-src 'self' data: blob: fastmd-local:; font-src 'self' data:; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

const LOCAL_SOURCES = new Set([
  "'self'",
  "'none'",
  'data:',
  'blob:',
  "'strict-dynamic'",
  "'report-sample'",
  "'unsafe-hashes'",
]);

const REMOTE_SCHEMES = ['http:', 'https:', 'ws:', 'wss:', 'ftp:'] as const;
const NONE_REQUIRED = ['connect-src', 'frame-src', 'object-src'] as const;
const INLINE_FORBIDDEN_DIRECTIVES = new Set([
  'script-src',
  'script-src-elem',
  'script-src-attr',
  'default-src',
]);
const CUSTOM_SCHEME_RE = /^[a-z][a-z0-9+.-]*:$/;

const META_CSP_RE = /<meta\b[^>]*http-equiv\s*=\s*["']?Content-Security-Policy["']?[^>]*>/gi;
const META_CONTENT_RE = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i;
const REMOTE_TAG_RE = /<(script|link|img|iframe|source|video|audio|embed|object)\b[^>]*\b(src|href|data)\s*=\s*["']?\s*((?:https?:)?\/\/[^"'\s>]+)/gi;
const REMOTE_CSS_RE = /@import\s+(?:url\()?\s*["']?(?:https?:)?\/\/|url\(\s*["']?(?:https?:)?\/\//gi;
const INLINE_SCRIPT_RE = /<script\b(?![^>]*\bsrc\s*=)[^>]*>([\s\S]*?)<\/script>/gi;
const EVENT_HANDLER_RE = /\son\w+\s*=\s*(?:"[^"]*"|'[^']*')/gi;
const EVAL_CALL_RE = /(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(|\bset(?:Timeout|Interval)\s*\(\s*['"`]/g;
const EVAL_CALL_TEST_RE = /(?<![\w$.])eval\s*\(|\bnew\s+Function\s*\(|\bset(?:Timeout|Interval)\s*\(\s*['"`]/;

/** Parse a CSP string into a directive -> token[] map (first occurrence wins per W3C CSP). */
export function parseCsp(policy: string): Record<string, string[]> {
  const directives: Record<string, string[]> = {};
  for (const part of policy.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (tokens.length === 0) continue;
    const name = tokens[0].toLowerCase();
    if (!Object.hasOwn(directives, name)) {
      directives[name] = tokens.slice(1);
    }
  }
  return directives;
}

function isNonceOrHash(tokenLower: string): boolean {
  return tokenLower.startsWith("'nonce-") || tokenLower.startsWith("'sha");
}

/**
 * Validate a CSP policy string against the FastMD strict offline rules
 * (parity with `tools/fm_gates/guards/offline_csp_check`).
 */
export function checkCsp(policy: string): CspCheckResult {
  const violations: string[] = [];
  if (typeof policy !== 'string') {
    return { ok: false, violations: ['[csp-invalid] CSP policy must be a string'] };
  }

  const directives = parseCsp(policy);
  const defaultSrc = Object.hasOwn(directives, 'default-src') ? directives['default-src'] : undefined;

  if (defaultSrc === undefined) {
    violations.push('[csp-default] default-src missing');
  } else if (
    defaultSrc.length === 0 ||
    defaultSrc.some((tok) => {
      const tl = tok.toLowerCase();
      return tl !== "'none'" && tl !== "'self'" && !isNonceOrHash(tl);
    })
  ) {
    violations.push(`[csp-default] default-src must be 'none' or 'self', got ${defaultSrc.join(' ')}`);
  }

  for (const name of NONE_REQUIRED) {
    const eff = Object.hasOwn(directives, name)
      ? directives[name]
      : name === 'frame-src' && Object.hasOwn(directives, 'child-src')
        ? directives['child-src']
        : defaultSrc;

    if (!eff || eff.length !== 1 || eff[0].toLowerCase() !== "'none'") {
      const actual = eff && eff.length > 0 ? eff.join(' ') : '<unset>';
      violations.push(`[csp-none] effective ${name} must be 'none', got ${actual}`);
    }
  }

  for (const [name, tokens] of Object.entries(directives)) {
    for (const token of tokens) {
      const tl = token.toLowerCase();
      if (tl === "'unsafe-eval'") {
        violations.push(`[csp-eval] ${name} allows 'unsafe-eval'`);
      } else if (tl === "'unsafe-inline'" && INLINE_FORBIDDEN_DIRECTIVES.has(name)) {
        violations.push(`[csp-inline] ${name} allows 'unsafe-inline'`);
      } else if (LOCAL_SOURCES.has(tl) || isNonceOrHash(tl) || tl.startsWith("'")) {
        continue;
      } else if (
        tl === '*' ||
        REMOTE_SCHEMES.some((scheme) => tl.startsWith(scheme)) ||
        tl.startsWith('//') ||
        tl.includes('.') ||
        tl.startsWith('*')
      ) {
        violations.push(`[csp-remote] ${name} allows remote source ${token}`);
      } else if (!CUSTOM_SCHEME_RE.test(tl)) {
        violations.push(`[csp-remote] ${name} allows host source ${token}`);
      }
    }
  }

  return { ok: violations.length === 0, violations };
}

/** Validate a CSS string against remote `@import` or `url(http...)` rules. */
export function checkCssOfflineCsp(css: string): CspCheckResult {
  const violations: string[] = [];
  if (typeof css !== 'string') {
    return { ok: false, violations: ['[css-invalid] CSS must be a string'] };
  }
  for (const match of css.matchAll(REMOTE_CSS_RE)) {
    violations.push(`[remote-css] ${match[0].slice(0, 60)}`);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Validate a shell HTML document for strict offline CSP parity with `offline_csp_check`:
 * requires a valid `<meta http-equiv="Content-Security-Policy">`, forbids remote tags/CSS,
 * and forbids `eval`/`new Function`/string-timer calls in inline scripts or event attributes.
 */
export function checkShellHtmlCsp(html: string): CspCheckResult {
  const violations: string[] = [];
  if (typeof html !== 'string') {
    return { ok: false, violations: ['[html-invalid] HTML document must be a string'] };
  }

  const metas = [...html.matchAll(META_CSP_RE)];
  if (metas.length === 0) {
    violations.push('[csp-missing] no <meta http-equiv=Content-Security-Policy>');
  }
  for (const meta of metas) {
    const contentMatch = META_CONTENT_RE.exec(meta[0]);
    const policy = contentMatch ? (contentMatch[1] ?? contentMatch[2] ?? '') : '';
    const policyRes = checkCsp(policy);
    violations.push(...policyRes.violations);
  }

  for (const tag of html.matchAll(REMOTE_TAG_RE)) {
    violations.push(`[remote-resource] <${tag[1]} ${tag[2]}=${tag[3].slice(0, 50)}>`);
  }
  for (const css of html.matchAll(REMOTE_CSS_RE)) {
    violations.push(`[remote-css] ${css[0].slice(0, 60)}`);
  }
  for (const script of html.matchAll(INLINE_SCRIPT_RE)) {
    for (const ev of script[1].matchAll(EVAL_CALL_RE)) {
      violations.push(`[inline-eval] ${ev[0]}`);
    }
  }
  for (const handler of html.matchAll(EVENT_HANDLER_RE)) {
    if (EVAL_CALL_TEST_RE.test(handler[0])) {
      violations.push(`[inline-eval] ${handler[0].trim().slice(0, 60)}`);
    }
  }

  return { ok: violations.length === 0, violations };
}

/** Render a `<meta http-equiv="Content-Security-Policy" ...>` tag for shell HTML documents. */
export function renderCspMetaTag(policy: string = OFFLINE_CSP): string {
  const escaped = policy.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  return `<meta http-equiv="Content-Security-Policy" content="${escaped}">`;
}
