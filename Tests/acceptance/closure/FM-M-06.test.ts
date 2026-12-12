// FM-M-06 closure slice (J-14 clause "cells verified below the manifest level are listed in the report"). Kept outside
// journeys/ because FM-M-04 runs journey J-14 before FM-M-06 exists; run.sh --all and --slice FM-M-06 include it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, read, shipCells } from '../lib/repo.ts';
import { checkEvidence } from '../lib/evidence.ts';

test('closure report lists each ship cell whose verify_mode is not native, with its mode', () => {
  const rel = join('Docs', 'refactor', 'UNIFIED_REFACTOR_CLOSURE.md');
  assert.ok(existsSync(join(ROOT, rel)), `missing ${rel} (owner FM-M-06)`);
  const report = read(rel).split('\n');
  const missing = shipCells().filter((c) => c.verify_mode !== 'native')
    .filter((c) => !report.some((l) => l.includes(c.id) && l.includes(c.verify_mode))).map((c) => `${c.id} (${c.verify_mode})`);
  assert.deepEqual(missing, []);
});

test('closure evidence: every gate and every journey green, recorded on one commit that HEAD contains', () => {
  checkEvidence('FM-M-06', ['suites', 'same_commit']);
});
