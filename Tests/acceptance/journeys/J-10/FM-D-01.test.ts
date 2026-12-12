// J-10 slice of FM-D-01: the frozen macOS security/trigger kernel is unchanged and green; the host speaks the wire formats.
import { test } from 'node:test';
import { mustRun } from '../../lib/repo.ts';
import { assertWire } from '../../lib/probe.ts';

test('J-10 kernel non-regression: 9 frozen kernel hashes and 11 frozen kernel tests (verify/keep)', () => {
  mustRun('macOS kernel check (owner FM-D-01)', 'bash', ['verify/keep/check_kernel.sh']);
});
test('J-10 macOS wire probe agrees with every shared wire case', () => assertWire('macos'));
