// J-08 slice of FM-D-01: the macOS host saves with fingerprint conflict detection (the closed-canvas real-host
// writeback run is FM-M-04 evidence: the closed studio is not upstream of FM-D-01).
import { test } from 'node:test';
import { assertSave } from '../../lib/probe.ts';

test('J-08 macOS host save probe: match saves the line edit, moved mtime/size is a conflict', () => assertSave('macos'));
