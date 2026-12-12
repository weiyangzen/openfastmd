// T2 evidence coverage (evidence/SCHEMA.md): every log validates and the union reaches the item's requirements.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { A, identity, run, shipCells, version } from './repo.ts';

const req = () => JSON.parse(readFileSync(join(A, 'evidence', 'requirements.json'), 'utf8'));

export function evidenceRecords(item: string): any[] {
  const dir = join(A, 'evidence', item);
  const files = existsSync(dir) ? readdirSync(dir).filter((f) => /\.(json|jsonl|log)$/.test(f)).sort() : [];
  if (!files.length) throw new Error(`no structured evidence under Tests/acceptance/evidence/${item}/ (T2: record it on the real host with evidence/drivers/)`);
  const recs: any[] = [];
  for (const f of files) {
    const p = join(dir, f);
    const v = run('python3', [join(A, 'evidence', 'validate.py'), p]);
    assert.equal(v.status, 0, v.out);
    const text = readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
    if (/\.json$/.test(f)) recs.push(...[JSON.parse(text)].flat());
    else recs.push(...text.split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)));
  }
  return recs;
}

export function checkEvidence(item: string, keys: string[]) {
  const R = req(), need = R.items[item], recs = evidenceRecords(item), problems: string[] = [];
  const has = (rs: any[], suite: string) => Object.entries(R.suites[suite]).every(([n, res]) => rs.some((r) => r.scenarios.some((s: any) => s.name === n && s.result === res)));
  const alt = (rs: any[], spec: string) => spec.split('|').some((s) => has(rs, s) && (s !== 'trigger-open-with' || rs.some((r) => r.trigger === 'open-with' && r.owner_signoff)));
  if (keys.includes('per_session')) for (const [session, specs] of Object.entries<string[]>(need.per_session)) {
    const rs = recs.filter((r) => r.session === session && (!need.host_os || r.host_os === need.host_os));
    for (const spec of specs) if (!alt(rs, spec)) problems.push(`${session}: suite ${spec} not covered`);
  }
  if (keys.includes('suites')) for (const s of need.suites) if (!has(recs, s)) problems.push(`suite ${s} not covered`);
  if (keys.includes('per_host')) for (const [key, specs] of Object.entries<string[]>(need.per_host)) {
    const [oses, ver] = key.split('@');
    const rs = recs.filter((r) => oses.split('|').includes(r.host_os) && (!ver || r.host_version.includes(ver)));
    for (const spec of specs) if (!alt(rs, spec)) problems.push(`${key}: suite ${spec} not covered`);
  }
  if (keys.includes('launch_cells')) for (const c of shipCells()) {
    if (!recs.some((r) => r.scenarios.some((s: any) => s.name === `j14-launch-golden:${c.id}` && s.result === 'pass'))) problems.push(`cell ${c.id}: no launch evidence`);
  }
  if (keys.includes('same_commit')) {
    const commits = [...new Set(recs.map((r) => r.commit))];
    if (commits.length !== 1 || !commits[0]) problems.push(`records name ${commits.length} commits (need exactly one)`);
    else if (run('git', ['merge-base', '--is-ancestor', commits[0], 'HEAD']).status !== 0) problems.push(`commit ${commits[0]} is not an ancestor of HEAD`);
  }
  const ids = identity().editions;
  for (const r of recs.filter((x) => ['macos', 'windows', 'ubuntu', 'ios', 'android'].includes(x.host_os))) {
    const e = ids[r.edition] ?? {};
    if (![e.macosBundleId, e.iosBundleId, e.androidApplicationId, e.tauriIdentifier].includes(r.app_id)) problems.push(`app_id ${r.app_id} is not a ${r.edition} identifier`);
    if (r.app_version !== version()) problems.push(`app_version ${r.app_version} != VERSION ${version()}`);
  }
  assert.deepEqual(problems, []);
  return recs;
}
