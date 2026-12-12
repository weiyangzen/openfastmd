// J-11 full journey (FM-M-04): both mobile editions open the golden documents offline on iOS and Android API 27/35.
import { test } from 'node:test';
import { checkEvidence } from '../../lib/evidence.ts';

test('J-11 full: real-host evidence per host (macOS, Windows or Ubuntu writeback; iOS, Android API 27 and API 35 offline render)', () => {
  checkEvidence('FM-M-04', ['per_host']);
});
