import assert from 'node:assert/strict';
import { test } from 'vitest';
import { macInfoPlist } from '../src/mac-info-plist.ts';

test('a normal app omits microphone access and the accessory app flag', () => {
  const plist = macInfoPlist({ CFBundleName: 'One <two> & three' }, true);
  assert.ok(plist.includes('One &lt;two&gt; &amp; three'));
  assert.doesNotMatch(plist, /NSMicrophoneUsageDescription|LSUIElement/);
  assert.ok(macInfoPlist({}, false).includes('<key>LSUIElement</key><true/>'));
});
