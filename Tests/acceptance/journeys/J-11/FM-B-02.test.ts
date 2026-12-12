// J-11 slice of FM-B-02: the Android core extracts the same diagram fences as the oracle and speaks the shared wire formats.
import { test } from 'node:test';
import { assertFences, assertWire } from '../../lib/probe.ts';

test('J-11 Android fence probe equals the oracle on every golden document', () => assertFences('android'));
test('J-11 Android wire probe agrees with every shared wire case', () => assertWire('android'));
