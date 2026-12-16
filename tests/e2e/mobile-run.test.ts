import assert from 'node:assert/strict';
import { test } from 'vitest';
import { needsLocalDaemon, selectedTargets, targetSelected } from './mobile-run.ts';

test('--target names the selected targets in every spelling the CLI takes', () => {
  assert.deepEqual(selectedTargets(['run']), []);
  assert.deepEqual(selectedTargets(['run', '--target', 'ios']), ['ios']);
  assert.deepEqual(selectedTargets(['run', '-t', 'ios,android']), ['ios', 'android']);
  assert.deepEqual(selectedTargets(['run', '--target=macos,windows', '--target', 'web']), ['macos', 'windows', 'web']);
});

test('without --target every target of the config is selected', () => {
  for (const name of ['ios', 'android', 'web', 'macos', 'windows']) {
    assert.equal(targetSelected(name, ['run']), true, name);
    assert.equal(targetSelected(name, ['run', '--target', name]), true, name);
  }
  assert.equal(targetSelected('ios', ['run', '--target', 'android']), false);
  assert.equal(targetSelected('android', ['run', '--target=web,macos,windows']), false);
});

test('a local mobile run prepares the selected device before the SDK attaches', () => {
  assert.ok(needsLocalDaemon('android', true, ['run']));
  assert.ok(needsLocalDaemon('android', true, ['run', '--target=web,android']));
  assert.ok(needsLocalDaemon('ios', true, ['run', '--target', 'ios', 'scenarios/router']));
  assert.ok(needsLocalDaemon('ios', false, ['run', '-t', 'ios', '--device', 'sim']));
  assert.ok(needsLocalDaemon('ios', true, ['doctor', '--target', 'ios']));
  assert.ok(needsLocalDaemon('android', true, ['mcp']));
  // A legacy config names its own target.
  assert.ok(needsLocalDaemon('android-aar', true, ['run', '--target=web,android-aar']));
});

test('listing, unconfigured devices, and other targets leave the local daemon alone', () => {
  assert.equal(needsLocalDaemon('ios', true, ['list', '--target', 'ios']), false);
  assert.equal(needsLocalDaemon('android', false, ['run']), false);
  assert.equal(needsLocalDaemon('android', true, ['run', '--target', 'ios']), false);
  assert.equal(needsLocalDaemon('ios', true, ['run', '-t', 'web']), false);
  assert.equal(needsLocalDaemon('ios', true, ['run', '--target', 'macos,windows']), false);
  assert.equal(needsLocalDaemon('android', true, ['run', '--target=macos']), false);
});
