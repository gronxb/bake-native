import assert from 'node:assert/strict';
import { test } from 'vitest';
import { PLATFORMS, ariaRole, isDesktop, isMobile, isPlatform, isWeb, only } from './platform.ts';

test('the five platforms are the five target names, mobile first', () => {
  assert.deepEqual([...PLATFORMS], ['ios', 'android', 'web', 'macos', 'windows']);
});

test('every platform belongs to exactly one family', () => {
  const families = PLATFORMS.map((platform) => [platform, isMobile(platform), isWeb(platform), isDesktop(platform)]);
  assert.deepEqual(families, [
    ['ios', true, false, false],
    ['android', true, false, false],
    ['web', false, true, false],
    ['macos', false, false, true],
    ['windows', false, false, true],
  ]);
});

test('an unknown label belongs to no family', () => {
  for (const label of ['', 'linux', 'iOS', 'ios-cloud', 'android-cloud']) {
    assert.equal(isPlatform(label), false, label);
    assert.equal(isMobile(label) || isWeb(label) || isDesktop(label), false, label);
  }
});

test('ariaRole() is the ARIA role on the web and the desktop, and the named native role on mobile', () => {
  const roles = PLATFORMS.map((platform) => [platform, ariaRole(platform, 'tab', 'button')]);
  assert.deepEqual(roles, [
    ['ios', 'button'],
    ['android', 'button'],
    ['web', 'tab'],
    ['macos', 'tab'],
    ['windows', 'tab'],
  ]);
});

test('only() returns the platforms option the runner filters on', () => {
  assert.deepEqual(only(['ios', 'android'], 'drives the soft keyboard'), { platforms: ['ios', 'android'] });
  assert.deepEqual(only(['web'], 'asserts the browser dialog API'), { platforms: ['web'] });
  assert.deepEqual(only(['ios', 'android', 'web', 'macos'], 'no UI Automation value pattern yet'), {
    platforms: ['ios', 'android', 'web', 'macos'],
  });
});

test('only() copies the list it is given', () => {
  const platforms = ['macos', 'windows'] as const;
  const option = only(platforms, 'checks the window title bar');
  assert.notEqual(option.platforms, platforms);
  // The literal tuple type survives, so the runner narrows the fixtures to these targets.
  const narrowed: ['macos', 'windows'] = option.platforms;
  assert.deepEqual(narrowed, ['macos', 'windows']);
});

test('only() rejects a list that binds nothing', () => {
  assert.throws(() => only([], 'no platform'), /at least one platform/);
  assert.throws(() => only([...PLATFORMS], 'everywhere'), /all five platforms/);
  assert.throws(() => only(['windows', 'macos', 'web', 'android', 'ios'], 'everywhere'), /all five platforms/);
  assert.throws(() => only(['ios', 'ios', 'android', 'web', 'macos', 'windows'], 'everywhere'), /all five platforms/);
});

test('only() rejects a platform name it does not know', () => {
  assert.throws(() => only(['ios', 'linux' as never], 'typo'), /unknown platform "linux"/);
  assert.throws(() => only(['ios-cloud' as never], 'old target name'), /unknown platform "ios-cloud"/);
  assert.throws(() => only('ios' as never, 'not a list'), /at least one platform/);
});

test('only() rejects a missing reason', () => {
  assert.throws(() => only(['ios'], ''), /say why/);
  assert.throws(() => only(['ios'], '   '), /say why/);
  assert.throws(() => only(['ios'], undefined as never), /say why/);
});
