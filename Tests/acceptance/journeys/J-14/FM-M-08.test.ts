// J-14 slice of FM-M-08: the matrix driver lists exactly the ship cells, derives identity from one source, builds a cell.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, identity, json, mustRun, shipCells, version } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';

test('J-14 build_matrix.sh --list prints exactly the 16 ship cells; fm_release check agrees with VERSION and identity.json', () => {
  const got = mustRun('build_matrix --list (owner FM-M-08)', 'bash', ['Scripts/build_matrix.sh', '--list']).stdout.split(/\s+/).filter(Boolean);
  assert.deepEqual(got.sort(), shipCells().map((c) => c.id).sort());
  assert.equal(got.length, 16);
  mustRun('fm_release check (owner FM-M-08)', join(ROOT, 'tools', 'fm_release', 'fm_release'), ['check']);
});

// Master instrument change 2026-12-05: FM-M-08 does not depend on host items; the real build of this cell is J-14 at FM-M-04.
test('J-14 fm_release derives open-web-noarch cell.json from VERSION/identity.json; without the web host the build refuses and names its owner', () => {
  const out = mustRun('fm_release cell-json (owner FM-M-08)', join(ROOT, 'tools', 'fm_release', 'fm_release'), ['cell-json', '--cell', 'open-web-noarch', '--format', 'json']).stdout;
  const cell = JSON.parse(out), spec = json('release/matrix.json').cells.find((c: any) => c.id === 'open-web-noarch');
  assert.deepEqual(cell, { id: spec.id, edition: 'open', host: spec.host, arch: spec.arch, version: version(), identity: identity().editions.open });
  if (!existsSync(join(ROOT, 'packages', 'endpoints', 'desktop', 'web'))) {
    const r = spawnSync('bash', ['Scripts/build_matrix.sh', '--cell', 'open-web-noarch'], { cwd: ROOT, encoding: 'utf8' });
    assert.match(`${r.stdout}${r.stderr}`, /owner FM-D-06/);
    assert.ok(!existsSync(join(ROOT, 'build', 'matrix', 'open-web-noarch', 'cell.json')), 'no artifact without the host');
  }
});
