// J-12 slice of FM-M-05: three-repo sync against local bare remotes: export, community PR import with dual-edition
// regression, push with cursor advance, zero-loop dry run, and refusal of patches that touch excluded paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, appendFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { ROOT, mustRun, run, tmp } from '../../lib/repo.ts';
import { checkEvidence } from '../../lib/evidence.ts';

const SCRIPTS = { mallard: 'Scripts/sync_open_mallard.sh', openfastmd: 'Scripts/sync_openfastmd.sh' } as const;
const ID = ['-c', 'user.name=FastMD Acceptance', '-c', 'user.email=acceptance@example.invalid'];
const git = (cwd: string, ...a: string[]) => mustRun(`git ${a[0]}`, 'git', [...ID, ...a], { cwd });
const need = () => { for (const s of Object.values(SCRIPTS)) if (!existsSync(join(ROOT, s))) throw new Error(`missing ${s} (owner FM-M-05)`); };

test('J-12 export-check of both projections passes on the candidate tree', () => {
  need();
  for (const s of Object.values(SCRIPTS)) mustRun(`${s} export-check (owner FM-M-05)`, 'bash', [s, 'export-check']);
});

/** A disposable hub: clone of HEAD with the candidate working tree laid over it and committed. */
function hub(): string {
  const d = tmp('fm09-sync-'), h = join(d, 'hub');
  mustRun('clone hub', 'git', ['clone', '-q', '--no-hardlinks', ROOT, h]);
  for (const f of run('git', ['ls-files', '-co', '--exclude-standard']).stdout.split('\n').filter(Boolean)) {
    if (!existsSync(join(ROOT, f))) continue;
    mkdirSync(dirname(join(h, f)), { recursive: true });
    cpSync(join(ROOT, f), join(h, f));
  }
  git(h, 'add', '-A');
  if (run('git', ['diff', '--cached', '--quiet'], { cwd: h }).status !== 0) git(h, 'commit', '-q', '-m', 'acceptance: candidate tree');
  return h;
}

test('J-12 community PR round trip on bare remotes for mallard and openfastmd; excluded paths are refused', () => {
  need();
  const h = hub(), d = dirname(h), mark = join(d, 'regression.log');
  const env = { FASTMD_SYNC_MALLARD_REMOTE: join(d, 'mallard.git'), FASTMD_SYNC_OPENFASTMD_REMOTE: join(d, 'openfastmd.git'),
    FASTMD_SYNC_CONFIRM: 'yes', FASTMD_SYNC_REGRESSION_CMD: `echo ran >> '${mark}'` };
  for (const r of [env.FASTMD_SYNC_MALLARD_REMOTE, env.FASTMD_SYNC_OPENFASTMD_REMOTE]) mustRun('bare remote', 'git', ['init', '-q', '--bare', '-b', 'main', r]);
  const sync = (repo: keyof typeof SCRIPTS, ...a: string[]) => run('bash', [SCRIPTS[repo], ...a], { cwd: h, env });
  const ok = (repo: keyof typeof SCRIPTS, ...a: string[]) => { const r = sync(repo, ...a); assert.equal(r.status, 0, `${repo} ${a.join(' ')}\n${r.out.slice(-1500)}`); return r; };
  const pins = (repo: string) => JSON.parse(readFileSync(join(h, 'sync', 'upstream_pins.json'), 'utf8')).repos[`weiyangzen/${repo}`];
  for (const repo of ['mallard', 'openfastmd'] as const) {
    const remote = repo === 'mallard' ? env.FASTMD_SYNC_MALLARD_REMOTE : env.FASTMD_SYNC_OPENFASTMD_REMOTE;
    ok(repo, 'push');
    assert.match(ok(repo, 'push', '--dry-run').out, /pending: 0\b/);
    const first = pins(repo).last_synced_sha;
    assert.ok(first, `${repo}: cursor set after the first push`);
    const c = join(d, `contrib-${repo}`);
    mustRun('clone remote', 'git', ['clone', '-q', remote, c]);
    const doc = run('git', ['ls-files', '*.md'], { cwd: c }).stdout.split('\n').filter(Boolean)[0];
    assert.ok(doc, `${repo}: exported tree has a Markdown document`);
    const line = `Community fix for ${repo} (acceptance J-12).`;
    appendFileSync(join(c, doc), `\n${line}\n`);
    git(c, 'commit', '-qam', 'docs: community fix');
    git(c, 'push', '-q', 'origin', 'HEAD:refs/pull/1/head');
    const before = run('git', ['rev-parse', 'HEAD'], { cwd: h }).stdout.trim();
    const runsBefore = existsSync(mark) ? readFileSync(mark, 'utf8').split('\n').filter(Boolean).length : 0;
    ok(repo, 'pull-community', '--pr', '1');
    assert.notEqual(run('git', ['rev-parse', 'HEAD'], { cwd: h }).stdout.trim(), before, `${repo}: PR imported as a hub commit`);
    assert.ok(run('git', ['grep', '-l', line], { cwd: h }).stdout.trim(), `${repo}: PR content present in the hub`);
    assert.ok(readFileSync(mark, 'utf8').split('\n').filter(Boolean).length > runsBefore, `${repo}: dual-edition regression ran`);
    ok(repo, 'push');
    assert.notEqual(pins(repo).last_synced_sha, first, `${repo}: cursor advanced`);
    assert.match(ok(repo, 'push', '--dry-run').out, /pending: 0\b/, `${repo}: no loop after the import`);
  }
  const c = join(d, 'contrib-openfastmd');
  for (const [n, path] of [['2', 'Docs/refactor/evil.md'], ['3', 'closed/evil.txt']]) {
    git(c, 'fetch', '-q', 'origin');
    git(c, 'checkout', '-q', '-B', `evil-${n}`, 'origin/main');
    mkdirSync(dirname(join(c, path)), { recursive: true });
    writeFileSync(join(c, path), 'malicious\n');
    git(c, 'add', '-A');
    git(c, 'commit', '-qm', 'docs: innocent looking change');
    git(c, 'push', '-q', '-f', 'origin', `HEAD:refs/pull/${n}/head`);
    const before = run('git', ['rev-parse', 'HEAD'], { cwd: h }).stdout.trim();
    assert.notEqual(sync('openfastmd', 'pull-community', '--pr', n).status, 0, `patch touching ${path} must be refused`);
    assert.equal(run('git', ['rev-parse', 'HEAD'], { cwd: h }).stdout.trim(), before, `hub unchanged after refusing ${path}`);
    assert.equal(existsSync(join(h, path)), false);
  }
});

test('J-12 sync evidence: export checks, one community PR per public repo, no loop, excluded path refused', () => {
  checkEvidence('FM-M-05', ['suites']);
});
