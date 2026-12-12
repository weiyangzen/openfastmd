#!/usr/bin/env node
// Upstream differential judge (CANON-MERMAID-SUPERSET): compares an original Mermaid text with a
// round-tripped text using the pinned upstream mermaid@11.14.0 as the referee.
//
//   differ.mjs <original> <roundtripped>   exit 0 = same verdict and, when accepted, same diagram
//                                          type and identical node/edge/subgraph sets and db facts;
//                                          exit 1 = difference; exit 2 = usage/environment error.
//   differ.mjs --verdict <file>...         prints the upstream verdict of each file (exit 0).
// Output is a single JSON report on stdout.
import { readFileSync } from 'node:fs';
import { compare, verdict, PIN } from './upstream.mjs';

async function main(argv) {
  if (argv[0] === '--verdict') {
    const out = [];
    for (const f of argv.slice(1)) out.push({ file: f, ...(await verdict(readFileSync(f, 'utf8'))) });
    process.stdout.write(JSON.stringify({ upstream: `mermaid@${PIN}`, verdicts: out }, null, 1) + '\n');
    return 0;
  }
  if (argv.length !== 2) {
    process.stderr.write('usage: differ.mjs <original> <roundtripped> | differ.mjs --verdict <file>...\n');
    return 2;
  }
  const [fa, fb] = argv;
  const report = { original: fa, roundtripped: fb, ...(await compare(readFileSync(fa, 'utf8'), readFileSync(fb, 'utf8'))) };
  process.stdout.write(JSON.stringify(report, null, 1) + '\n');
  return report.equal ? 0 : 1;
}

main(process.argv.slice(2)).then((code) => process.exit(code), (err) => {
  process.stderr.write(`differ: ${err && err.stack || err}\n`);
  process.exit(2);
});
