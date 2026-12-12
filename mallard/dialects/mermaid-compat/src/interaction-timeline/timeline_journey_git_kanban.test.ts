import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validate } from '@mallard/core';
import { parse, serialize } from './index.ts';

test('timeline parses directions, sections, multi-events, and continuations losslessly', () => {
  const src = [
    'timeline TD',
    '  title Platform Milestones',
    '  2024 : Launch : Beta',
    '       : Open Source',
    '  section Phase 2',
    '    2025 : Federation',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics, []);
  assert.equal(res.ir.type, 'timeline');
  if (res.ir.type !== 'timeline') return;

  assert.equal(res.ir.direction, 'TD');
  assert.deepEqual(res.ir.sections, ['Phase 2']);
  assert.equal(res.ir.periods.length, 2);
  assert.deepEqual(res.ir.periods[0].events, ['Launch', 'Beta', 'Open Source']);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);
});

test('journey preserves repeated sections, multi-actors, and optional actor fields', () => {
  const src = [
    'journey',
    '  accTitle: User Onboarding',
    '  accDescr: End-to-end journey',
    '  title Daily Flow',
    '  section Morning',
    '    Wake up: 4: Me',
    '    Commute: 2: Me, Bus',
    '  section Evening',
    '    Read: 5:',
    '  section Morning',
    '    Plan: 3',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(res.diagnostics, []);
  assert.equal(res.ir.type, 'journey');
  if (res.ir.type !== 'journey') return;

  assert.deepEqual(res.ir.sections, ['Morning', 'Evening', 'Morning']);
  assert.equal(res.ir.tasks[1].people.length, 2);
  assert.deepEqual(res.ir.tasks[2].people, ['']);
  assert.deepEqual(res.ir.tasks[3].people, []);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);
});

test('gitGraph validates branches, merges, cherry-pick merge parents, and commit types', () => {
  const src = [
    'gitGraph TB:',
    '  commit id: "init" tag: "v0.1"',
    '  branch "feat/x" order: 2',
    '  commit id: "fx1" type: HIGHLIGHT',
    '  checkout main',
    '  commit id: "m2" type: REVERSE',
    '  merge "feat/x" id: "M1" tag: "rc1"',
    '  branch release',
    '  commit id: "r1"',
    '  cherry-pick id: "M1" parent: "m2"',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'gitGraph');
  if (res.ir.type !== 'gitGraph') return;

  assert.equal(res.ir.direction, 'TB');
  assert.equal(res.ir.commits.length, 6);
  assert.deepEqual(validate(res.ir), []);
  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  const badCases = [
    'gitGraph\n  commit\n  branch main\n',
    'gitGraph\n  commit\n  checkout missing\n',
    'gitGraph\n  merge missing\n',
    'gitGraph\n  commit\n  reset main\n',
    'gitGraph\n  commit id: "A"\n  branch f\n  commit id: "B"\n  checkout main\n  merge f id: "M"\n  branch rel\n  commit id: "C"\n  cherry-pick id: "M"\n',
  ];
  for (const bad of badCases) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for:\n${bad}`);
    assert.ok(errs.some((d) => d.line >= 1 && d.column >= 1));
  }
});

test('kanban parses sections, levels, metadata blocks, and rejects out-of-order indentation', () => {
  const src = [
    'kanban',
    '  col1[Todo]',
    "    t1[Write spec]@{ ticket: MC-10, assigned: 'alice', priority: 'High' }",
    '    [Implicit task]',
    '  col2[Done]',
    '    t2((Shipped))@{ priority: "Very Low" }',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'kanban');
  if (res.ir.type !== 'kanban') return;

  assert.equal(res.ir.sections.length, 2);
  assert.equal(res.ir.sections[0].level, 2);
  assert.equal(res.ir.items.length, 3);
  assert.equal(res.ir.items[0].ticket, 'MC-10');
  assert.equal(res.ir.items[0].assigned, 'alice');
  assert.equal(res.ir.items[0].priority, 'High');
  assert.equal(res.ir.items[2].shape, 'circle');

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  const badIndent = parse('kanban\n      first\n    second\n');
  const errs = badIndent.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].line, 3);
});

test('parse reports frontmatter-shifted error lines for unknown interaction keywords', () => {
  const src = [
    '---',
    'title: Unknown',
    '---',
    'unknownDiagram',
    '  a --> b',
  ].join('\n');
  const res = parse(src);
  const errs = res.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].line, 4);
  assert.equal(errs[0].column, 1);
});
