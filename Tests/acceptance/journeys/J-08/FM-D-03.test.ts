// J-08 slice of FM-D-03: the Tauri host speaks the shared wire formats and saves with conflict detection.
import { test } from 'node:test';
import { assertSave, assertWire } from '../../lib/probe.ts';

test('J-08 Tauri wire probe agrees with every shared wire case', () => assertWire('tauri'));
test('J-08 Tauri save probe: match saves, moved fingerprint is a conflict', () => assertSave('tauri'));
