import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, serialize } from './index.ts';

test('stateDiagram and stateDiagram-v2 handle composite states, concurrent dividers, fork/join/choice, notes, direction, and classDef', () => {
  const src = [
    'stateDiagram-v2',
    '  direction LR',
    '  classDef calm fill:#fff,stroke:#333',
    '  state fork_state <<fork>>',
    '  state join_state <<join>>',
    '  state choice_state <<choice>>',
    '  [*] --> Active',
    '  state Active {',
    '    direction TB',
    '    [*] --> NumLockOff',
    '    --',
    '    [*] --> CapsLockOff',
    '  }',
    '  Active --> choice_state : check',
    '  choice_state --> fork_state : yes',
    '  fork_state --> A:::calm',
    '  A --> join_state',
    '  join_state --> [*]',
    '  note right of Active : Active composite note',
    '  note left of A',
    '    Multi line',
    '    state note',
    '  end note',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'stateDiagram');
  assert.equal(res.ir.keyword, 'stateDiagram-v2');
  assert.equal(res.ir.subgraphs.length, 1);
  assert.equal(res.ir.subgraphs[0].id, 'Active');
  assert.equal(res.ir.subgraphs[0].direction, 'TB');
  assert.equal(res.ir.nodes.find((n) => n.id === 'fork_state')?.shape, 'fork');
  assert.equal(res.ir.nodes.find((n) => n.id === 'join_state')?.shape, 'join');
  assert.equal(res.ir.nodes.find((n) => n.id === 'choice_state')?.shape, 'choice');
  assert.ok(res.ir.nodes.find((n) => n.id === 'A')?.classes?.includes('calm'));
  assert.equal(res.ir.notes?.length, 2);

  const s1 = serialize(res.ir);
  assert.match(s1, /state fork_state <<fork>>/);
  assert.match(s1, /state join_state <<join>>/);
  assert.match(s1, /state choice_state <<choice>>/);
  assert.match(s1, /\n\s*--\n/);
  assert.match(s1, /end note/);
  assert.equal(serialize(parse(s1).ir), s1);

  const v1 = parse('stateDiagram\n  s1 --> s2\n');
  assert.equal(v1.ir.type, 'state');
  assert.equal(v1.ir.keyword, 'stateDiagram');
});

test('state rejects PlantUML syntax and unclosed composite blocks with line/column', () => {
  const bad = parse('stateDiagram\n  if "Ready" then\n    -->[yes] Go\n  endif\n}');
  const errs = bad.diagnostics.filter((d) => d.severity === 'error');
  assert.ok(errs.length >= 1);
  assert.ok(errs.every((d) => d.line >= 1 && d.column >= 1));
});

test('classDiagram and classDiagram-v2 handle generics, namespaces, stereotypes, lollipops, cardinalities, notes, and callbacks', () => {
  const src = [
    'classDiagram-v2',
    '  namespace Domain {',
    '    class Repo~T~ {',
    '      <<interface>>',
    '      +List~T~ items',
    '      +find(id int) T',
    '    }',
    '    class Impl:::highlight {',
    '      -int count',
    '      +save()*',
    '    }',
    '  }',
    '  Repo~T~ <|.. Impl : implements',
    '  Impl ()-- Storage : uses',
    '  Impl "1" *-- "*" Item : owns',
    '  note for Impl "Repository implementation"',
    '  callback Impl "onImplClick" "Inspect"',
    '  link Repo "https://example.com/repo" "Docs"',
    '  cssClass "Storage" external',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'classDiagram');
  assert.equal(res.ir.keyword, 'classDiagram-v2');
  assert.equal(res.ir.subgraphs.length, 1);
  assert.equal(res.ir.subgraphs[0].id, 'Domain');
  assert.ok(res.ir.subgraphs[0].nodeIds.includes('Repo'));
  assert.ok(res.ir.subgraphs[0].nodeIds.includes('Impl'));

  const repo = res.ir.nodes.find((n) => n.id === 'Repo');
  assert.equal(repo?.attrs?.generic, 'T');
  assert.deepEqual(repo?.attrs?.annotations, ['interface']);

  const owns = res.ir.edges.find((e) => e.label === 'owns');
  assert.equal(owns?.attrs?.leftCardinality, '1');
  assert.equal(owns?.attrs?.rightCardinality, '*');

  const s1 = serialize(res.ir);
  assert.match(s1, /namespace Domain \{/);
  assert.match(s1, /class Repo~T~ \{/);
  assert.match(s1, /<<interface>>/);
  assert.match(s1, /\(\)--/);
  assert.match(s1, /note for Impl/);
  assert.match(s1, /callback Impl/);
  assert.match(s1, /link Repo/);
  assert.equal(serialize(parse(s1).ir), s1);

  const v1 = parse('classDiagram\n  A <|-- B\n');
  assert.equal(v1.ir.type, 'class');
  assert.equal(v1.ir.keyword, 'classDiagram');
});

test('classDiagram rejects empty diagrams and top-level HTML-escaped stereotypes', () => {
  for (const bad of ['classDiagram-v2\n', 'classDiagram\n  &lt;&lt;interface&gt;&gt; A\n']) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for ${bad}`);
    assert.ok(errs.some((d) => d.line >= 1 && d.column >= 1));
  }
});

test('erDiagram handles PK/FK/UK, comments, aliases, symbolic and verbose cardinalities', () => {
  const src = [
    'erDiagram',
    '  p[Person] {',
    '    string id PK "Primary key"',
    '    string email UK',
    '  }',
    '  o["Customer Order"] {',
    '    int order_id PK',
    '    string person_id FK',
    '  }',
    '  p ||--o{ o : places',
    '  p 1 optionally to zero or more ITEM : watches',
    '  ITEM }|..|{ TAG : has',
  ].join('\n');

  const res = parse(src);
  assert.deepEqual(
    res.diagnostics.filter((d) => d.severity === 'error'),
    [],
  );
  assert.equal(res.ir.type, 'er');
  assert.equal(res.ir.keyword, 'erDiagram');
  assert.equal(res.ir.nodes[0].id, 'p');
  assert.equal(res.ir.nodes[0].attrs?.alias, 'Person');
  assert.equal(res.ir.nodes[1].id, 'o');
  assert.equal(res.ir.nodes[1].attrs?.alias, 'Customer Order');

  assert.equal(res.ir.edges[0].attrs?.identifying, true);
  assert.equal(res.ir.edges[1].attrs?.identifying, false);
  assert.equal(res.ir.edges[2].attrs?.identifying, false);

  const s1 = serialize(res.ir);
  assert.match(s1, /p\[Person\]/);
  assert.match(s1, /o\["Customer Order"\]/);
  assert.match(s1, /string id PK "Primary key"/);
  assert.match(s1, /p \|\|--o\{ o : places/);
  assert.equal(serialize(parse(s1).ir), s1);
});

test('erDiagram rejects invalid characters in quoted entity names and malformed relationships', () => {
  for (const bad of ['erDiagram\n  "Blo%rf"\n', 'erDiagram\n  "Blo\\rf"\n', 'erDiagram\n  A xxx B : has\n', 'erDiagram\n  A ||..|{\n']) {
    const errs = parse(bad).diagnostics.filter((d) => d.severity === 'error');
    assert.ok(errs.length >= 1, `Expected error for ${bad}`);
    assert.ok(errs.some((d) => d.line >= 1 && d.column >= 1));
  }
});
