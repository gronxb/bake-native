import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  validateAndroid,
  validateAndroidUsesFeatures,
  validateAndroidUsesPermissions,
  validateIosInfoPlist,
  validatePermissionsConfig,
} from './mobile-permissions.ts';
import { ANDROID_MAX_SDK, ANDROID_MIN_SDK, ConfigError } from './types.ts';

const fail = (where: string, what: string): never => {
  throw new ConfigError(`bake.config.ts${where}: ${what}`);
};

describe('validatePermissionsConfig', () => {
  test('accepts booleans, non-empty usage strings, and structured platform overrides', () => {
    assert.equal(validatePermissionsConfig(undefined, 'permissions', '', fail), undefined);
    const out = validatePermissionsConfig(
      {
        camera: 'Take photos',
        microphone: true,
        location: {
          usage: 'Find nearby places',
          ios: 'Allow location access',
          android: ['android.permission.ACCESS_FINE_LOCATION', 'android.permission.ACCESS_COARSE_LOCATION'],
        },
        notifications: {
          ios: false,
          android: 'android.permission.POST_NOTIFICATIONS',
        },
      },
      'permissions',
      '',
      fail,
    );
    assert.equal(out?.camera, 'Take photos');
    assert.equal(out?.microphone, true);
  });

  test('rejects unknown permissions, blank strings, unknown nested keys, and invalid Android names', () => {
    assert.throws(() => validatePermissionsConfig([], 'permissions', '', fail), /must be an object/);
    assert.throws(
      () => validatePermissionsConfig({ teleport: true }, 'permissions', '', fail),
      /unknown permission "teleport"/,
    );
    assert.throws(
      () => validatePermissionsConfig({ camera: '   ' }, 'permissions', '', fail),
      /usage description must be a non-empty string/,
    );
    assert.throws(
      () => validatePermissionsConfig({ camera: { extra: 1 } }, 'permissions', '', fail),
      /unknown key permissions\.camera\.extra/,
    );
    assert.throws(
      () => validatePermissionsConfig({ camera: { ios: '' } }, 'permissions', '', fail),
      /permissions\.camera\.ios must be a non-empty string or false/,
    );
    assert.throws(
      () => validatePermissionsConfig({ camera: { android: 'bad perm!' } }, 'permissions', '', fail),
      /valid Android permission name/,
    );
    assert.throws(
      () => validatePermissionsConfig({ camera: { android: [] } }, 'permissions', '', fail),
      /non-empty array of valid Android permission names/,
    );
  });
});

describe('validateIosInfoPlist', () => {
  test('accepts strings, booleans, finite numbers, arrays, and nested dictionaries', () => {
    const out = validateIosInfoPlist(
      {
        ITSAppUsesNonExemptEncryption: false,
        UIBackgroundModes: ['fetch', 'remote-notification'],
        NSAppTransportSecurity: { NSAllowsArbitraryLoads: true, CustomPort: 8080 },
      },
      'targets[0]',
      '',
      fail,
    );
    assert.equal(out.ITSAppUsesNonExemptEncryption, false);
    assert.deepEqual(out.UIBackgroundModes, ['fetch', 'remote-notification']);
  });

  test('rejects non-finite numbers, null, invalid keys, and non-objects', () => {
    assert.throws(() => validateIosInfoPlist([], 't', '', fail), /must be an object/);
    assert.throws(() => validateIosInfoPlist({ 'bad key': true }, 't', '', fail), /invalid Info\.plist key/);
    assert.throws(() => validateIosInfoPlist({ Num: Number.POSITIVE_INFINITY }, 't', '', fail), /finite number/);
    assert.throws(() => validateIosInfoPlist({ Nil: null }, 't', '', fail), /string, boolean, finite number/);
  });
});

describe('validateAndroidUsesPermissions & validateAndroidUsesFeatures', () => {
  test('validates Android permission names and feature objects', () => {
    assert.deepEqual(validateAndroidUsesPermissions(['android.permission.NFC'], 't', '', fail), [
      'android.permission.NFC',
    ]);
    assert.throws(() => validateAndroidUsesPermissions('x', 't', '', fail), /must be an array/);
    assert.throws(() => validateAndroidUsesPermissions(['bad perm'], 't', '', fail), /valid Android permission name/);

    assert.deepEqual(
      validateAndroidUsesFeatures(
        [{ name: 'android.hardware.nfc' }, { name: 'android.hardware.camera', required: true }],
        't',
        '',
        fail,
      ),
      [
        { name: 'android.hardware.nfc', required: false },
        { name: 'android.hardware.camera', required: true },
      ],
    );
    assert.throws(
      () => validateAndroidUsesFeatures([{ name: 'android.hardware.nfc', extra: 1 }], 't', '', fail),
      /unknown key t\.usesFeatures\[0\]\.extra/,
    );
    assert.throws(
      () => validateAndroidUsesFeatures([{ name: 'android.hardware.nfc', required: 'yes' }], 't', '', fail),
      /required must be a boolean/,
    );
  });
});

describe('validateAndroid', () => {
  test('defaults to ANDROID_MIN_SDK and enforces API level bounds', () => {
    assert.deepEqual(validateAndroid(undefined, '', fail), { minSdk: ANDROID_MIN_SDK, explicit: false });
    assert.deepEqual(validateAndroid({}, '', fail), { minSdk: ANDROID_MIN_SDK, explicit: false });
    assert.deepEqual(validateAndroid({ minSdk: ANDROID_MIN_SDK }, '', fail), {
      minSdk: ANDROID_MIN_SDK,
      explicit: true,
    });
    assert.deepEqual(validateAndroid({ minSdk: ANDROID_MAX_SDK }, '', fail), {
      minSdk: ANDROID_MAX_SDK,
      explicit: true,
    });

    assert.throws(() => validateAndroid(31, '', fail), /android must be an object/);
    assert.throws(() => validateAndroid({ targetSdk: 35 }, '', fail), /unknown key "android\.targetSdk"/);
    assert.throws(() => validateAndroid({ minSdk: ANDROID_MIN_SDK - 1 }, '', fail), /must be an API level/);
    assert.throws(() => validateAndroid({ minSdk: ANDROID_MAX_SDK + 1 }, '', fail), /must be an API level/);
    assert.throws(() => validateAndroid({ minSdk: 30.5 }, '', fail), /must be an API level/);
  });
});
