import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkCsp,
  checkCssOfflineCsp,
  checkShellHtmlCsp,
  OFFLINE_CSP,
  parseCsp,
  renderCspMetaTag,
} from './index.ts';

test('OFFLINE_CSP passes checkCsp and renders a valid shell meta tag', () => {
  assert.deepEqual(checkCsp(OFFLINE_CSP), { ok: true, violations: [] });
  const parsed = parseCsp(OFFLINE_CSP);
  assert.deepEqual(parsed['default-src'], ["'none'"]);
  assert.deepEqual(parsed['script-src'], ["'self'"]);
  assert.deepEqual(parsed['frame-src'], ["'none'"]);
  assert.deepEqual(parsed['object-src'], ["'none'"]);

  const html = [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    renderCspMetaTag(),
    '<script type="module" src="./assets/app.js"></script>',
    '<link rel="stylesheet" href="./assets/app.css">',
    '</head>',
    '<body><div id="app"></div></body>',
    '</html>',
  ].join('\n');
  assert.deepEqual(checkShellHtmlCsp(html), { ok: true, violations: [] });
});

test('checkCsp allows self/none default-src, nonces/hashes, child-src fallback for frame-src, and local custom schemes', () => {
  const validPolicies = [
    "default-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'",
    "default-src 'self'; connect-src 'none'; child-src 'none'; object-src 'none'; style-src 'self' 'unsafe-inline'",
    "default-src 'none' 'sha256-abc123='; script-src 'self' 'nonce-xyz'; img-src 'self' data: blob: fastmd-local:; connect-src 'none'; frame-src 'none'; object-src 'none'",
    "default-src 'none'; script-src 'self' 'strict-dynamic'; font-src 'self' data:",
  ];
  for (const policy of validPolicies) {
    assert.deepEqual(checkCsp(policy), { ok: true, violations: [] }, policy);
  }
});

test('checkCsp enforces all offline_csp_check directive and source rules', () => {
  const invalidCases = [
    { name: 'missing default-src', policy: "script-src 'self'; connect-src 'none'; frame-src 'none'; object-src 'none'" },
    { name: 'empty default-src', policy: "default-src ; connect-src 'none'; frame-src 'none'; object-src 'none'" },
    { name: 'default-src data:', policy: "default-src data:; connect-src 'none'; frame-src 'none'; object-src 'none'" },
    { name: 'connect-src self', policy: "default-src 'none'; connect-src 'self'" },
    { name: 'frame-src self', policy: "default-src 'none'; frame-src 'self'" },
    { name: 'object-src self', policy: "default-src 'none'; object-src 'self'" },
    { name: 'default-src self without explicit none directives', policy: "default-src 'self'" },
    { name: 'unsafe-eval in script-src', policy: "default-src 'none'; script-src 'self' 'unsafe-eval'" },
    { name: 'unsafe-eval in default-src', policy: "default-src 'self'; script-src 'unsafe-eval'; connect-src 'none'; frame-src 'none'; object-src 'none'" },
    { name: 'unsafe-inline in script-src', policy: "default-src 'none'; script-src 'self' 'unsafe-inline'" },
    { name: 'unsafe-inline in script-src-elem', policy: "default-src 'none'; script-src-elem 'self' 'unsafe-inline'" },
    { name: 'unsafe-inline in script-src-attr', policy: "default-src 'none'; script-src-attr 'unsafe-inline'" },
    { name: 'unsafe-inline in default-src', policy: "default-src 'self' 'unsafe-inline'; connect-src 'none'; frame-src 'none'; object-src 'none'" },
    { name: 'wildcard source', policy: "default-src *; connect-src 'none'; frame-src 'none'; object-src 'none'" },
    { name: 'wildcard subdomain', policy: "default-src 'none'; img-src *.example.com" },
    { name: 'https scheme', policy: "default-src 'none'; img-src https:" },
    { name: 'http origin', policy: "default-src 'none'; img-src http://127.0.0.1:1420" },
    { name: 'ws scheme', policy: `${OFFLINE_CSP}; connect-src ws://localhost:1420` },
    { name: 'wss scheme', policy: `${OFFLINE_CSP}; connect-src wss://example.com` },
    { name: 'ftp scheme', policy: "default-src 'none'; img-src ftp://files.example.com" },
    { name: 'protocol-relative url', policy: "default-src 'none'; img-src //cdn.example.com" },
    { name: 'bare hostname', policy: "default-src 'none'; img-src localhost" },
  ];

  for (const { name, policy } of invalidCases) {
    const result = checkCsp(policy);
    assert.equal(result.ok, false, name);
    assert.ok(result.violations.length > 0, name);
  }
});

test('checkShellHtmlCsp and checkCssOfflineCsp catch missing meta, remote tags/CSS, and inline eval', () => {
  assert.equal(checkShellHtmlCsp('<!doctype html><html><head></head><body></body></html>').ok, false);
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}<script src="https://cdn.example.com/app.js"></script></head></html>`,
    ).ok,
    false,
  );
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}<link rel="stylesheet" href="//cdn.example.com/a.css"></head></html>`,
    ).ok,
    false,
  );
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}<style>@import url("https://example.com/a.css");</style></head></html>`,
    ).ok,
    false,
  );
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}</head><body><script>eval("1+1")</script></body></html>`,
    ).ok,
    false,
  );
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}</head><body><script>const f = new Function("return 1");</script></body></html>`,
    ).ok,
    false,
  );
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}</head><body><script>setTimeout("alert(1)", 10)</script></body></html>`,
    ).ok,
    false,
  );
  assert.equal(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}</head><body><button onclick="eval('1')">x</button></body></html>`,
    ).ok,
    false,
  );

  // Local CSS and non-resource anchor links remain allowed.
  assert.deepEqual(
    checkShellHtmlCsp(
      `<!doctype html><html><head>${renderCspMetaTag()}</head><body><a href="https://example.com/docs">docs</a><img src="fastmd-local://doc/a.png"></body></html>`,
    ),
    { ok: true, violations: [] },
  );

  assert.deepEqual(checkCssOfflineCsp('body { background: url("./bg.png"); }'), { ok: true, violations: [] });
  assert.equal(checkCssOfflineCsp('@import "https://example.com/fonts.css";').ok, false);
  assert.equal(checkCssOfflineCsp('body { background: url(//example.com/a.png); }').ok, false);
});
