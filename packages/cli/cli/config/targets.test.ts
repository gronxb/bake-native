import assert from 'node:assert/strict';
import { join, resolve } from 'node:path';
import { describe, test } from 'vitest';
import { validateTargets } from './targets.ts';
import { createMemoryFs } from '../../test/config-memory-fs.ts';
import { ANDROID_MIN_SDK, ConfigError, DEFAULT_CONFIG_TARGETS, IOS_MIN_OS_VERSION } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

const ROOT = resolve('/virtual/app');

describe('validateTargets (in-memory ConfigFs)', () => {
  test('only enables microphone use on explicit macOS opt-in', () => {
    const fs = createMemoryFs({ root: ROOT });
    const mac = (options: object) =>
      validateTargets([{ target: 'mac', ...options }], ROOT, '', fail, fs).desktopPackages.mac;
    assert.equal(mac({})?.microphoneUsageDescription, undefined);
    assert.equal(mac({ microphoneUsageDescription: 'Record a note' })?.microphoneUsageDescription, 'Record a note');
    for (const value of [true, 42, '', '  ']) {
      assert.throws(() => mac({ microphoneUsageDescription: value }), /microphoneUsageDescription/);
    }
  });

  test('defaults to DEFAULT_CONFIG_TARGETS when omitted and validates string target arrays', () => {
    const fs = createMemoryFs({ root: ROOT });
    assert.deepEqual(validateTargets(undefined, ROOT, '', fail, fs), {
      targets: [...DEFAULT_CONFIG_TARGETS],
      desktopPackages: {},
    });

    const out = validateTargets(['web', 'ios', 'android'], ROOT, '', fail, fs);
    assert.deepEqual(out.targets, ['web', 'ios', 'android']);
    assert.deepEqual(out.desktopPackages, {});
  });

  test('reports accurate line:column for unknown or duplicate targets via advancing cursor', () => {
    const fs = createMemoryFs({ root: ROOT });
    const text = "export default {\n  targets: [\n    'web',\n    'linux',\n  ],\n};\n";
    assert.throws(
      () => validateTargets(['web', 'linux'], ROOT, text, fail, fs),
      /bake\.config\.ts:4:5: targets\[1\]: "linux" is not a target; use web, ios, android, mac, windows/,
    );

    const dupText = "export default {\n  targets: [\n    'web',\n    'web',\n  ],\n};\n";
    assert.throws(
      () => validateTargets(['web', 'web'], ROOT, dupText, fail, fs),
      /bake\.config\.ts:4:5: targets\[1\]: "web" is listed twice/,
    );
  });

  test('rejects non-array, empty array, web target objects, wrong-home keys, and cross-target keys', () => {
    const fs = createMemoryFs({ root: ROOT });
    assert.throws(() => validateTargets('web', ROOT, '', fail, fs), /targets must be an array/);
    assert.throws(() => validateTargets([], ROOT, '', fail, fs), /targets is empty/);
    assert.throws(
      () => validateTargets([{ target: 'web' }], ROOT, '', fail, fs),
      /does not accept target-level options/,
    );
    assert.throws(
      () => validateTargets([{ target: 'ios', appId: 'com.acme.app' }], ROOT, '', fail, fs),
      /targets\[0\]\.appId belongs in app\.ios\.appId/,
    );
    assert.throws(
      () => validateTargets([{ target: 'mac', nsis: true }], ROOT, '', fail, fs),
      /only applies to the 'windows' target/,
    );
    assert.throws(
      () => validateTargets([{ target: 'windows', dmg: true }], ROOT, '', fail, fs),
      /only applies to the 'mac' target/,
    );
    assert.throws(
      () => validateTargets([{ target: 'ios', signing: {} }], ROOT, '', fail, fs),
      /only applies to desktop targets \('mac', 'windows'\)/,
    );
    assert.throws(
      () => validateTargets([{ target: 'android', infoPlist: {} }], ROOT, '', fail, fs),
      /only applies to the 'ios' target/,
    );
    assert.throws(
      () => validateTargets([{ target: 'ios', minSdk: 31 }], ROOT, '', fail, fs),
      /only applies to the 'android' target/,
    );
    assert.throws(
      () => validateTargets([{ target: 'mac', mystery: 1 }], ROOT, '', fail, fs),
      /unknown key targets\[0\]\.mystery/,
    );
  });

  test('validates ios, android, mac, and windows target objects including injected fs resources', () => {
    const fs = createMemoryFs({
      root: ROOT,
      files: {
        'assets/bg.png': 'png',
        'assets/data.txt': 'data',
      },
    });
    const out = validateTargets(
      [
        { target: 'ios', minimumOSVersion: '17.2', infoPlist: { CustomFlag: true } },
        {
          target: 'android',
          minSdk: 31,
          usesPermissions: ['android.permission.VIBRATE'],
          usesFeatures: [{ name: 'android.hardware.camera' }],
        },
        {
          target: 'mac',
          minimumSystemVersion: '15.0',
          dmg: { background: './assets/bg.png' },
          resources: { 'data.txt': './assets/data.txt' },
        },
        { target: 'windows', nsis: true },
      ],
      ROOT,
      '',
      fail,
      fs,
    );

    assert.deepEqual(out.targets, ['ios', 'android', 'mac', 'windows']);
    assert.deepEqual(out.iosTarget, {
      minimumOSVersion: '17.2',
      minimumOSVersionExplicit: true,
      infoPlist: { CustomFlag: true },
    });
    assert.deepEqual(out.androidTarget, {
      minSdk: 31,
      minSdkExplicit: true,
      usesPermissions: ['android.permission.VIBRATE'],
      usesFeatures: [{ name: 'android.hardware.camera', required: false }],
    });
    assert.equal(out.desktopPackages.mac?.minimumSystemVersion, '15.0');
    assert.equal(out.desktopPackages.mac?.minimumSystemVersionExplicit, true);
    assert.equal(out.desktopPackages.mac?.dmg?.background, join(ROOT, 'assets/bg.png'));
    assert.deepEqual(out.desktopPackages.mac?.resources, [
      { dest: 'data.txt', src: join(ROOT, 'assets/data.txt'), isDir: false },
    ]);
    assert.deepEqual(out.desktopPackages.windows?.nsis, { mode: 'generated', installMode: 'perUser' });

    // Defaults when explicit versions omitted
    const defaults = validateTargets([{ target: 'ios' }, { target: 'android' }, { target: 'mac' }], ROOT, '', fail, fs);
    assert.equal(defaults.iosTarget?.minimumOSVersion, IOS_MIN_OS_VERSION);
    assert.equal(defaults.iosTarget?.minimumOSVersionExplicit, false);
    assert.equal(defaults.androidTarget?.minSdk, ANDROID_MIN_SDK);
    assert.equal(defaults.androidTarget?.minSdkExplicit, false);
    assert.equal(defaults.desktopPackages.mac?.minimumSystemVersion, '14.0');
    assert.equal(defaults.desktopPackages.mac?.minimumSystemVersionExplicit, false);

    // Minimum version enforcement
    assert.throws(
      () => validateTargets([{ target: 'ios', minimumOSVersion: '15.0' }], ROOT, '', fail, fs),
      /must be 16\.0 or later/,
    );
    assert.throws(
      () => validateTargets([{ target: 'mac', minimumSystemVersion: '13.5' }], ROOT, '', fail, fs),
      /must be 14\.0 or later/,
    );
  });
});
