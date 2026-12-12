// J-13 slice of FM-D-04: Windows Explorer select -> Space (probe + real Windows 11 evidence).
import { test } from 'node:test';
import { assertTrigger } from '../../lib/probe.ts';
import { checkEvidence } from '../../lib/evidence.ts';

test('J-13 Windows trigger probe over the shared scenarios', () => assertTrigger('windows'));
test('J-13 Windows 11 evidence: trigger suite in a Win32 session and installer association', () => { checkEvidence('FM-D-04', ['per_session', 'suites']); });
