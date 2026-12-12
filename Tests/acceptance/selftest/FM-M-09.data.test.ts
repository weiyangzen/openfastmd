// FM-M-09 self-test: golden documents, ranking fixture, evidence validator and drivers are well formed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { A, GOLDEN_DOCS, fences, golden, manifest, run, tmp } from '../lib/repo.ts';
import { guard, upstreamVerdicts } from '../lib/guards.ts';

test('golden mermaid document: one accepted fence per upstream id, detected as that id; the J-01 superset is accepted', () => {
  const fs = fences(golden('mermaid_all_ids.md'));
  const ids = Object.keys(manifest().diagrams).sort();
  const marked = fs.filter((x) => x.marker?.startsWith('mermaid:'));
  assert.deepEqual(marked.map((x) => x.marker!.slice(8)).sort(), ids);
  const v = upstreamVerdicts(marked.map((x) => x.source));
  assert.deepEqual(marked.filter((x, i) => !(v[i].accepted && v[i].detected === x.marker!.slice(8))).map((x) => x.marker), []);
  const sup = fs.find((x) => x.marker === 'j01-superset')!;
  assert.equal(upstreamVerdicts([sup.source])[0].accepted, true);
});

test('golden topology and studio documents: 8 topology keywords in mallard fences, CJK, relative local media, no leaks', () => {
  const md = golden('agent_topologies.md'), fs = fences(md);
  const kw = Object.fromEntries(fs.map((x) => [x.marker, x.source.trim().split(/\s/)[0]]));
  assert.deepEqual(kw, { 'topology:tree': 'tree', 'topology:behaviorTree': 'behaviorTree', 'topology:searchTree': 'searchTree', 'topology:matrix': 'matrix',
    'topology:dag': 'causalDag', 'topology:hypergraph': 'hypergraph', 'topology:petriNet': 'petriNet', 'topology:wiringDiagram': 'wiringDiagram' });
  assert.ok(fs.every((x) => x.lang === 'mallard') && /[一-鿿]/.test(md));
  for (const m of md.matchAll(/\]\((\.?\/?media\/[^)]+)\)/g)) assert.ok(existsSync(join(A, 'golden', m[1])), m[1]);
  const st = fences(golden('studio_metadata.md'));
  assert.deepEqual(st.map((x) => x.marker), ['studio:flowchart', 'studio:behaviorTree', 'studio:matrix']);
  assert.ok(st.every((x) => /^---\n(?:[\s\S]*\n)?mallard:\n[\s\S]*\n---\n/.test(x.source)), 'each studio fence carries a mallard: header');
  assert.ok(GOLDEN_DOCS.every((d) => !/\.(png|jpe?g|gif|mov|mp4)\)/i.test(golden(d))));
  const g = guard('head_leak_scan', join(A, 'golden'), '--all');
  assert.equal(g.status, 0, g.out);
});

test('ranking fixture: the stdlib reference reproduces it; ties, prefixes, CJK and empty results are covered', () => {
  const r = run('python3', [join(A, 'reference', 'bm25_reference.py'), '--check', join(A, 'golden', 'search_rank_fixture.json')], { env: { PYTHONDONTWRITEBYTECODE: '1' } });
  assert.equal(r.status, 0, r.out);
  const fx = JSON.parse(golden('search_rank_fixture.json'));
  assert.deepEqual([fx.spec.k, fx.spec.k1, fx.spec.b], [5, 1.2, 0.75]);
  const qs = fx.queries;
  assert.ok(qs.some((q: any) => /[一-鿿]/.test(q.text)) && qs.some((q: any) => q.expected.length === 0) && qs.some((q: any) => /[a-z0-9]$/.test(q.text)));
  assert.ok(qs.some((q: any) => q.scores.some((s: number, i: number) => i > 0 && s === q.scores[i - 1])), 'an exact tie exercises the id order');
});

const GOOD = { schema: 'fastmd-evidence/v1', item: 'FM-D-01', host_os: 'macos', host_version: '26.1', session: 'aqua', app_name: 'OpenFastMD',
  app_id: 'io.example.openfastmd.mac', app_version: '0.0.8', edition: 'open', recorded_at: '2026-12-05T10:00:00Z', recorder: 'operator',
  scenarios: [{ name: 'space-previews-single-md', result: 'pass', observation: 'preview opened for the selected file' }] };
const validate = (name: string, text: string) => { const d = tmp('fm09-ev-'), p = join(d, name); writeFileSync(p, text); return run('python3', [join(A, 'evidence', 'validate.py'), p]).status; };

test('validate.py accepts a structured log and rejects empty, failed, media, personal-path and malformed logs', () => {
  assert.equal(validate('a.json', JSON.stringify(GOOD)), 0);
  assert.equal(validate('a.jsonl', `${JSON.stringify(GOOD)}\n${JSON.stringify({ ...GOOD, session: 'aqua', recorder: 'automation' })}\n`), 0);
  assert.notEqual(run('python3', [join(A, 'evidence', 'validate.py'), '/dev/null']).status, 0);
  const sc = (s: any) => ({ ...GOOD, scenarios: [s] });
  const bad: Record<string, any> = {
    empty: '', notJson: '{', fail: sc({ ...GOOD.scenarios[0], result: 'fail' }), media: sc({ ...GOOD.scenarios[0], observation: 'see capture ' + 'shot.' + 'png' }),
    home: { ...GOOD, notes: 'log at /' + 'Users/' + 'mallory/fastmd.log' }, ip: { ...GOOD, notes: 'host ' + ['192', '168', '7', '9'].join('.') },
    missing: (({ app_id: _x, ...r }) => r)(GOOD), unknown: { ...GOOD, extra: 'x' }, badEnum: { ...GOOD, session: 'quartz' },
    dupe: { ...GOOD, scenarios: [GOOD.scenarios[0], GOOD.scenarios[0]] }, shortObs: sc({ ...GOOD.scenarios[0], observation: 'ok' }), noScenarios: { ...GOOD, scenarios: [] } };
  for (const [k, v] of Object.entries(bad)) assert.equal(validate('b.json', typeof v === 'string' ? v : JSON.stringify(v)), 1, k);
});

test('evidence requirements reference known suites; drivers exist and parse', () => {
  const req = JSON.parse(readFileSync(join(A, 'evidence', 'requirements.json'), 'utf8'));
  const used = Object.values<any>(req.items).flatMap((i) => [...(i.suites ?? []), ...Object.values<string[]>(i.per_session ?? {}).flat(), ...Object.values<string[]>(i.per_host ?? {}).flat()]);
  assert.deepEqual(used.flatMap((s: string) => s.split('|')).filter((s) => !(s in req.suites)), []);
  for (const sh of ['macos', 'ubuntu']) assert.equal(run('bash', ['-n', join(A, 'evidence', 'drivers', sh, 'record_evidence.sh')]).status, 0, sh);
  assert.ok(existsSync(join(A, 'evidence', 'drivers', 'windows', 'record_evidence.ps1')));
  const py = readFileSync(join(A, 'evidence', 'drivers', 'evidence_log.py'), 'utf8');
  assert.equal(run('python3', ['-c', 'import sys; compile(sys.stdin.read(), "evidence_log", "exec")'], { input: py }).status, 0);
  assert.ok(existsSync(join(A, 'evidence', 'SCHEMA.md')));
});
