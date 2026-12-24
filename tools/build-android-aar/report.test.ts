import assert from 'node:assert/strict';
import { test } from 'vitest';
import { writeZip } from '../../packages/cli/src/build-android-package.ts';
import { aarSizes, sizeReport } from './report.ts';

const both = { 'arm64-v8a': { bytes: 1000, gzip: 400 }, 'armeabi-v7a': { bytes: 700, gzip: 300 } };

test('the sizes are those of libbakenative.so for each ABI in the AAR', () => {
  const aar = writeZip({ 'jni/arm64-v8a/libbakenative.so': 'native', 'jni/x86_64/other.so': 'x', 'classes.jar': 'y' });
  const sizes = aarSizes(Buffer.from(aar));
  assert.deepEqual(Object.keys(sizes), ['arm64-v8a']);
  assert.equal(sizes['arm64-v8a'].bytes, 6);
});

test('a missing or empty required ABI fails', () => {
  assert.deepEqual(sizeReport(both, ['arm64-v8a', 'armeabi-v7a']).errors, []);
  const { 'arm64-v8a': only } = both;
  assert.match(sizeReport({ 'arm64-v8a': only }, ['arm64-v8a', 'armeabi-v7a']).errors.join(), /armeabi-v7a/);
  assert.equal(sizeReport({ 'arm64-v8a': { bytes: 0, gzip: 0 } }, ['arm64-v8a']).errors.length, 1);
});

test('growth above 3% of the baseline fails; an ABI without a baseline does not', () => {
  const at = (bytes: number) => sizeReport(both, [], { 'arm64-v8a': { bytes, gzip: 0 } });
  assert.deepEqual(at(980).errors, []);
  assert.match(at(980).text, /\| arm64-v8a \| 1000 \| 400 \| 980 \| \+2\.04% \|/);
  assert.match(at(960).errors.join(), /arm64-v8a grew by 4\.17%/);
  assert.match(at(980).text, /\| armeabi-v7a \| 700 \| 300 \| - \| - \|/);
});
