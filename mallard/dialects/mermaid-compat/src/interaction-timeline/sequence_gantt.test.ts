import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toAdjacencyMatrix, validate } from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import { diagramIds, parse, serialize } from './index.ts';

test('diagramIds exports all 6 interaction-timeline upstream identifiers', () => {
  assert.deepEqual([...diagramIds], [
    'sequence',
    'gantt',
    'timeline',
    'journey',
    'gitGraph',
    'kanban',
  ]);
});

test('sequenceDiagram handles create/destroy, control blocks, autonumber, all arrows, activations, and links', () => {
  const src = [
    '%%{init: {"sequence": {"wrap": false}}}%%',
    'sequenceDiagram',
    '  accTitle: Auth Flow',
    '  accDescr: Sequence covering blocks and links',
    '  autonumber 10 5',
    '  actor U as End User',
    '  participant API@{ "type": "boundary" } as Edge API',
    '  participant DB@{ "type": "database" }',
    '  links API: { "Repo": "https://example.com/repo" }',
    '  link API: Docs @ https://example.com/docs',
    '  properties API: { "tier": 1 }',
    '  Note over U,DB: Initial handshake',
    '  U->>+API: Login',
    '  create participant Tok as TokenSvc',
    '  API->>Tok: Issue token',
    '  alt valid',
    '    API-->>-U: 200 OK',
    '  else invalid',
    '    API--x U: 401 Denied',
    '  end',
    '  opt Audit',
    '    loop Retry 3x',
    '      API-)DB: Append log',
    '    end',
    '  end',
    '  par Fanout',
    '    API-->>DB: Sync',
    '  and Metrics',
    '    API-|\\DB: Top stick',
    '  end',
    '  critical Transaction',
    '    API->>DB: Commit',
    '  option Timeout',
    '    API--x DB: Rollback',
    '  end',
    '  rect rgb(240, 240, 240)',
    '    break Fatal',
    '      destroy Tok',
    '      API-x Tok: Terminate',
    '    end',
    '  end',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'sequence');
  if (res.ir.type !== 'sequence') return;

  assert.equal(res.ir.accTitle, 'Auth Flow');
  assert.equal(res.ir.autonumber?.start, 10);
  assert.equal(res.ir.autonumber?.step, 5);
  assert.equal(res.ir.actors.find((a) => a.id === 'API')?.type, 'boundary');
  assert.equal(res.ir.actors.find((a) => a.id === 'API')?.alias, 'Edge API');
  assert.equal(res.ir.actors.find((a) => a.id === 'API')?.links?.Docs, 'https://example.com/docs');
  assert.equal(res.ir.actors.find((a) => a.id === 'Tok')?.created, true);
  assert.equal(res.ir.actors.find((a) => a.id === 'Tok')?.destroyed, true);
  assert.deepEqual(validate(res.ir), []);
  assert.ok(toAdjacencyMatrix(res.ir).rows.includes('API'));

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  // Programmatic message mutation reflects in output
  res.ir.messages[0].text = 'Login mutated';
  assert.match(serialize(res.ir), /Login mutated/);
});

test('sequenceDiagram supports box groups with colors/titles and rejects nested boxes', () => {
  const src = [
    'sequenceDiagram',
    '  box rgb(200, 200, 200) Frontend',
    '    actor U@{ "type": "actor" } as User',
    '    participant UI@{ "type": "boundary" }',
    '  end',
    '  box lightgrey Backend',
    '    participant Svc',
    '  end',
    '  U->>UI: Open',
    '  UI->>Svc: Fetch',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'sequence');
  if (res.ir.type !== 'sequence') return;

  assert.equal(res.ir.boxes.length, 2);
  assert.equal(res.ir.boxes[0].title, 'Frontend');
  assert.deepEqual(res.ir.boxes[0].actorKeys, ['U', 'UI']);
  assert.equal(res.ir.boxes[1].color, 'lightgrey');
  assert.equal(res.ir.actors.find((a) => a.id === 'Svc')?.boxIndex, 1);

  const s1 = serialize(res.ir);
  assert.equal(serialize(parse(s1).ir), s1);

  const nested = parse('sequenceDiagram\n  box Outer\n    box Inner\n      participant A\n    end\n  end\n');
  assert.ok(nested.diagnostics.some((d) => d.severity === 'error' && d.line === 3));
});

test('sequenceDiagram rejects inactive deactivation, dangling destroy, and unclosed blocks with line/column', () => {
  const badDeact = parse('sequenceDiagram\n  Alice->>+Bob: hi\n  Bob->>-Alice: ok\n  Bob->>-Alice: fail\n');
  const e1 = badDeact.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(e1.length, 1);
  assert.equal(e1[0].line, 4);
  assert.ok(e1[0].column >= 1);

  const badDestroy = parse('sequenceDiagram\n  Alice->>Bob: hi\n  destroy Ghost\n  Alice->>Bob: next\n');
  const e2 = badDestroy.diagnostics.filter((d) => d.severity === 'error');
  assert.ok(e2.length >= 1);
  assert.ok(e2.every((d) => d.line >= 1 && d.column >= 1));

  const badLoop = parse('sequenceDiagram\n  loop Forever\n    Alice->>Bob: ping\n');
  assert.ok(badLoop.diagnostics.some((d) => d.severity === 'error' && d.line === 2));
});

test('gantt parses settings, excludes, tickInterval, weekday, vert, until, click, and frontmatter', () => {
  const src = [
    '---',
    'title: Release Gantt',
    'displayMode: compact',
    'mallard:',
    '  view: split',
    '---',
    'gantt',
    '  title Release Schedule',
    '  dateFormat YYYY-MM-DD',
    '  axisFormat %m-%d',
    '  tickInterval 1week',
    '  weekday monday',
    '  weekend friday',
    '  excludes weekends 2026-05-01',
    '  todayMarker off',
    '  section Build',
    '    Compile   :done, t1, 2026-04-01, 3d',
    '    WaitGate  :active, t2, after t1, until m1',
    '    Cutoff    :vert, v1, 2026-04-06, 1d',
    '    Ship      :milestone, m1, 2026-04-08, 0d',
    '  click t1 href "https://example.com/build"',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'gantt');
  if (res.ir.type !== 'gantt') return;

  assert.equal(res.ir.tickInterval, '1week');
  assert.equal(res.ir.weekday, 'monday');
  assert.equal(res.ir.weekend, 'friday');
  assert.deepEqual(res.ir.excludes, ['weekends', '2026-05-01']);
  assert.equal(res.ir.tasks.length, 4);
  assert.equal(res.ir.tasks[1].untilIds[0], 'm1');
  assert.equal(res.ir.tasks[2].vert, true);
  assert.equal(res.ir.clicks.length, 1);

  const s1 = serialize(res.ir);
  const env = decodeFence(s1);
  assert.equal(env.frontmatter?.displayMode, 'compact');
  assert.equal(env.mallard?.view, 'split');
  assert.equal(serialize(parse(s1).ir), s1);

  const badGantt = parse('gantt\n  dateFormat YYYY-MM-DD\n  missing data:\n');
  const errs = badGantt.diagnostics.filter((d) => d.severity === 'error');
  assert.equal(errs.length, 1);
  assert.equal(errs[0].line, 3);
  assert.ok(errs[0].column >= 1);
});
