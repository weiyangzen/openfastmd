// J-15 slice of FM-B-04: the iOS search implementation reproduces the cross-language ranking fixture.
import { test } from 'node:test';
import { assertRank } from '../../lib/probe.ts';

test('J-15 iOS rank probe: top-k order equals the reference for every fixture query', () => assertRank('iosHistory'));
