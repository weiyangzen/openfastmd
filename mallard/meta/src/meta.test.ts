import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createMallardCodec,
  createMallardDialectTable,
  diagramIds,
  hasZeroChroma,
  mermaidIds,
  parse,
  serialize,
  topologyIds,
} from './index.ts';
import { runMallardCli } from './cli.ts';

describe('@mallard/meta unified codec and CLI', () => {
  it('exposes all 30 upstream Mermaid ids plus all 8 topology and 7 math ids', () => {
    assert.equal(mermaidIds.length, 30);
    assert.equal(topologyIds.length, 8);
    assert.equal(diagramIds.length, 45);
    for (const id of ['flowchart', 'sequence', 'classDiagram', 'tree', 'behaviorTree', 'searchTree', 'matrix', 'dag', 'hypergraph', 'petriNet', 'wiringDiagram']) {
      assert.ok(diagramIds.includes(id), `missing ${id}`);
    }
  });

  it('parses and round-trips both Mermaid flowcharts and Mallard topologies idempotently', () => {
    const samples = [
      'flowchart LR\n  A[Start] --> B[End]\n',
      'tree TD\n  root "Root"\n    child "Child"\n',
      'matrix dsm\n  axes: [a, b]\n  sparse:\n    (a, b) = 1\n',
      'petriNet\n  place p1 "P1" [tokens=1]\n  transition t1 "T1"\n  p1 --> t1\n',
    ];
    for (const src of samples) {
      const r1 = parse(src);
      assert.deepEqual(r1.diagnostics.filter((d) => d.severity === 'error'), [], src);
      const s1 = serialize(r1.ir);
      const r2 = parse(s1);
      assert.equal(serialize(r2.ir), s1, src);
    }
  });

  it('keeps unknown diagram types lossless with W_UNKNOWN_DIAGRAM', () => {
    const src = 'agentflow\n  %% keep comment\n  step1 -> step2\n';
    const r = parse(src);
    assert.equal(r.diagnostics.some((d) => d.severity === 'error'), false);
    assert.equal(r.diagnostics.some((d) => d.code === 'W_UNKNOWN_DIAGRAM'), true);
    const out = serialize(r.ir);
    assert.ok(out.includes('%% keep comment'));
    assert.ok(out.includes('step1 -> step2'));
  });

  it('provides dialect codec and table helpers', () => {
    const codec = createMallardCodec();
    const table = createMallardDialectTable();
    assert.equal(codec.diagramIds.length, 45);
    assert.ok(table.mermaid && table.mallard);
  });

  it('CLI validates invalid topology with error code and renders deterministic monochrome SVG', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'mallard-meta-cli-'));
    try {
      const validFile = join(dir, 'valid.mmd');
      const invalidFile = join(dir, 'invalid.mmd');
      writeFileSync(validFile, 'dag\n  a "A"\n  b "B"\n  a --> b\n', 'utf8');
      writeFileSync(invalidFile, 'dag\n  a "A"\n  b "B"\n  a --> b\n  b --> a\n', 'utf8');

      let errOut = '';
      let stdOut = '';
      const badCode = await runMallardCli(['validate', invalidFile], {
        stdout: (s) => { stdOut += s; },
        stderr: (s) => { errOut += s; },
      });
      assert.notEqual(badCode, 0);
      assert.match(stdOut + errOut, /E_DAG_CYCLE/);

      const renderOnce = async () => {
        let out = '';
        let err = '';
        const rc = await runMallardCli(['svg', validFile], {
          stdout: (s) => { out += s; },
          stderr: (s) => { err += s; },
        });
        assert.equal(rc, 0, err);
        return out;
      };
      const svg1 = await renderOnce();
      const svg2 = await renderOnce();
      assert.equal(svg1, svg2);
      assert.ok(svg1.includes('<svg'));
      assert.ok(!/<script/i.test(svg1));
      assert.equal(hasZeroChroma(svg1), true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
