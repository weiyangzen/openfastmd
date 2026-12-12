// J-11 slice of FM-B-01: the iOS core extracts the same diagram fences as the oracle and speaks the shared wire formats.
import { test } from 'node:test';
import { assertFences, assertWire } from '../../lib/probe.ts';

test('J-11 iOS fence probe equals the oracle on every golden document', () => assertFences('ios'));
test('J-11 iOS wire probe agrees with every shared wire case', () => assertWire('ios'));
