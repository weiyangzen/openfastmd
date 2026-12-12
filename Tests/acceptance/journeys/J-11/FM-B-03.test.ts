// J-11 slice of FM-B-03: the iOS app project has open and closed configurations whose bundle ids come from release/identity.json.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { identity, mustRun } from '../../lib/repo.ts';

test('J-11 iOS project: generated, open + closed configurations, bundle id per edition = identity.json', () => {
  mustRun('generate iOS project (owner FM-B-03)', 'ruby', ['Scripts/generate_ios_xcodeproj.rb']);
  const P = ['-project', 'ios/FastMDMobile.xcodeproj'];
  const info = JSON.parse(mustRun('xcodebuild -list', 'xcodebuild', ['-list', '-json', ...P]).stdout).project;
  const ids = identity().editions;
  for (const edition of ['open', 'closed']) {
    const conf = info.configurations.filter((c: string) => c.toLowerCase().includes(edition));
    assert.ok(conf.length > 0, `${edition} configuration in ${info.configurations}`);
    for (const c of conf) {
      const s = JSON.parse(mustRun(`settings ${c}`, 'xcodebuild', ['-showBuildSettings', '-json', ...P, '-scheme', info.schemes[0], '-configuration', c, '-sdk', 'iphonesimulator']).stdout);
      const app = s.find((t: any) => t.buildSettings.WRAPPER_EXTENSION === 'app') ?? s[0];
      assert.equal(app.buildSettings.PRODUCT_BUNDLE_IDENTIFIER, ids[edition].iosBundleId, c);
    }
  }
});
