import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { resolvePermissions } from '@bake-native/codegen';
import { installedPermissionProblems, specPermissions } from './installed-permissions.ts';

const audio = { label: 'native.Audio', permissions: ['microphone'] };
const notifications = { label: 'native.Notifications', permissions: ['notifications'] };
const config = (shared: any, ios?: any, android?: any) =>
  resolvePermissions({ shared, ios, android, targets: ['ios', 'android'] });
const names = (...args: Parameters<typeof installedPermissionProblems>) =>
  installedPermissionProblems(...args).map((p) => p.permission);

describe('permissions of installed native parts', () => {
  test('a missing text on iOS names the part, the key, the line to add and the way out', () => {
    const [problem] = installedPermissionProblems('ios', [audio], [], config({}));
    assert.match(problem!.message, /^native\.Audio is installed, .*NSMicrophoneUsageDescription/);
    assert.match(problem!.message, /permissions: \{ microphone: 'Explain why/);
    assert.match(problem!.message, /permissions: \{ microphone: false \}/);
    assert.match(problem!.message, /App Review rejects/);
  });

  test('a text, a key in infoPlist, or `false` settles it', () => {
    assert.deepEqual(names('ios', [audio], [], config({ microphone: 'Record a note' })), []);
    assert.deepEqual(names('ios', [audio], [], config({ microphone: false })), []);
    assert.deepEqual(names('ios', [audio], [], config({ microphone: { ios: false } })), []);
    const plist = { infoPlist: { NSMicrophoneUsageDescription: 'Record a note' } };
    assert.deepEqual(names('ios', [audio], [], config({}, plist)), []);
    assert.deepEqual(names('android', [audio], [], config({ microphone: false })), []);
    const manifest = { usesPermissions: ['android.permission.RECORD_AUDIO'] };
    assert.deepEqual(names('android', [audio], [], config({}, undefined, manifest)), []);
  });

  test('an answer for one platform does not settle the other', () => {
    const androidOnly = config({}, undefined, { permissions: { microphone: true } });
    assert.deepEqual(names('ios', [audio], [], androidOnly), ['microphone']);
    assert.deepEqual(names('android', [audio], [], androidOnly), []);
    assert.deepEqual(names('android', [audio], [], config({ microphone: { ios: false, android: false } })), []);
  });

  test('without a config every permission is open; one in use, or without a text on iOS, is not', () => {
    assert.deepEqual(names('ios', [audio, notifications], []), ['microphone']);
    assert.deepEqual(names('android', [audio, notifications], []), ['microphone', 'notifications']);
    assert.deepEqual(names('ios', [audio], ['microphone']), []);
    for (const target of ['mac', 'windows'])
      assert.deepEqual(names(target, [audio, notifications], []), ['microphone'], target);
    assert.deepEqual(names('web', [audio], []), []);
  });

  test('two parts with one permission give one problem that names both', () => {
    const problems = installedPermissionProblems('android', [audio, { ...audio, label: 'the view Recorder' }], []);
    assert.equal(problems.length, 1);
    assert.match(problems[0]!.message, /^native\.Audio, the view Recorder are installed/);
  });

  test('the permissions of a spec are its own and its members', () => {
    const members = [{ permissions: ['microphone', 'camera'] }, {}];
    assert.deepEqual(specPermissions({ permissions: ['camera'], members }), ['camera', 'microphone']);
  });
});
