import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import {
  BAKE_PERMISSIONS,
  BAKE_PERMISSION_NAMES,
  checkHostInfoPlist,
  isBakePermissionName,
  missingPermissions,
  renderAndroidPermissionsManifest,
  renderIosInfoPlistFragment,
  resolvePermissions,
} from '../src/permissions.ts';

describe('permissions', () => {
  test('resolvePermissions merges shared and per-target configs deterministically', () => {
    const resolved = resolvePermissions({
      shared: {
        camera: 'Take "photos" & <videos>',
        notifications: true,
        location: { usage: 'Find nearby stores', android: ['android.permission.ACCESS_COARSE_LOCATION'] },
      },
      ios: {
        permissions: { biometrics: 'Unlock vault' },
        infoPlist: { UIRequiresFullScreen: true, UIBackgroundModes: ['audio', 'fetch'] },
      },
      android: {
        usesPermissions: ['android.permission.VIBRATE'],
        usesFeatures: [{ name: 'android.hardware.nfc', required: true }],
      },
      targets: ['ios', 'android'],
    });
    assert.deepEqual(resolved.declared, ['biometrics', 'camera', 'location', 'notifications']);
    assert.equal(resolved.iosInfoPlist.NSCameraUsageDescription, 'Take "photos" & <videos>');
    assert.equal(resolved.iosInfoPlist.NSFaceIDUsageDescription, 'Unlock vault');
    assert.equal(resolved.iosInfoPlist.UIRequiresFullScreen, true);
    assert.deepEqual(resolved.iosInfoPlist.UIBackgroundModes, ['audio', 'fetch']);
    assert.ok(resolved.androidUsesPermissions.includes('android.permission.CAMERA'));
    assert.ok(resolved.androidUsesPermissions.includes('android.permission.POST_NOTIFICATIONS'));
    assert.ok(resolved.androidUsesPermissions.includes('android.permission.VIBRATE'));
    assert.ok(resolved.androidUsesPermissions.includes('android.permission.ACCESS_COARSE_LOCATION'));
    assert.ok(!resolved.androidUsesPermissions.includes('android.permission.ACCESS_FINE_LOCATION'));
    assert.deepEqual(resolved.androidUsesFeatures, [
      { name: 'android.hardware.camera', required: false },
      { name: 'android.hardware.nfc', required: true },
    ]);
  });

  test('resolvePermissions says per platform which permissions the config sets to false', () => {
    const refused = (shared: any, targets: any = ['ios', 'android']) => resolvePermissions({ shared, targets }).refused;
    assert.equal(refused({ camera: 'Scan a receipt' }), undefined);
    assert.deepEqual(refused({ camera: false }), { ios: ['camera'], android: ['camera'] });
    assert.deepEqual(refused({ camera: false }, ['android']), { android: ['camera'] });
    assert.deepEqual(refused({ camera: { usage: 'Scan', android: false }, photos: { ios: false } }), {
      ios: ['photos'],
      android: ['camera'],
    });
  });

  test('resolvePermissions says per platform which permissions the config declares', () => {
    const { declared, declaredOn } = resolvePermissions({
      shared: { camera: 'Scan a receipt', microphone: 'Record a note', photos: { usage: 'Attach', ios: false } },
      ios: { permissions: { contacts: 'Find a friend' } },
      android: { permissions: { camera: false } },
      targets: ['ios', 'android'],
    });
    assert.deepEqual(declared, ['camera', 'contacts', 'microphone', 'photos']);
    assert.deepEqual(declaredOn, { ios: ['camera', 'contacts', 'microphone'], android: ['microphone', 'photos'] });
  });

  test('resolvePermissions fails closed on missing iOS usage string and unknown names', () => {
    assert.throws(
      () => resolvePermissions({ shared: { camera: true }, targets: ['ios'] }),
      /permissions\.camera: iOS requires a usage description string for NSCameraUsageDescription/,
    );
    assert.throws(
      () => resolvePermissions({ shared: { camera: '   ' }, targets: ['ios'] }),
      /must be a non-empty string/,
    );
    assert.throws(
      () => resolvePermissions({ shared: { unknownPerm: true } as any, targets: ['android'] }),
      /unknown permission "unknownPerm"/,
    );
    // Opting out on iOS succeeds without a usage string
    const androidOnly = resolvePermissions({ shared: { camera: { ios: false } }, targets: ['ios', 'android'] });
    assert.deepEqual(androidOnly.iosInfoPlist, {});
    assert.deepEqual(androidOnly.androidUsesPermissions, ['android.permission.CAMERA']);
  });

  test('renders XML fragments with proper escaping and checks host Info.plist', () => {
    const plist = renderIosInfoPlistFragment({
      NSCameraUsageDescription: 'Take "photos" & <videos>',
      EmptyList: [],
      FlagOff: false,
      FlagOn: true,
      Modes: ['audio'],
    });
    assert.match(
      plist,
      /<key>NSCameraUsageDescription<\/key>\n  <string>Take &quot;photos&quot; &amp; &lt;videos&gt;<\/string>/,
    );
    assert.match(plist, /<key>EmptyList<\/key>\n  <array\/>/);
    assert.match(plist, /<key>FlagOff<\/key>\n  <false\/>/);
    assert.match(plist, /<key>FlagOn<\/key>\n  <true\/>/);
    assert.equal(renderIosInfoPlistFragment({}), '');

    const nested = renderIosInfoPlistFragment({
      CFBundleURLTypes: [{ CFBundleURLName: 'app', CFBundleURLSchemes: ['myapp'] }],
      NSAppTransportSecurity: { NSAllowsLocalNetworking: true },
      CustomVersion: 2,
    });
    assert.match(nested, /<key>CFBundleURLTypes<\/key>\n  <array>\n    <dict>/);
    assert.match(nested, /<key>CFBundleURLSchemes<\/key>\n      <array>\n        <string>myapp<\/string>/);
    assert.match(nested, /<key>NSAllowsLocalNetworking<\/key>\n    <true\/>/);
    assert.match(nested, /<key>CustomVersion<\/key>\n  <integer>2<\/integer>/);

    const manifest = renderAndroidPermissionsManifest(
      ['android.permission.CAMERA', 'android.permission.CAMERA'],
      [{ name: 'android.hardware.camera', required: false }],
    );
    assert.equal(manifest.match(/uses-permission/g)?.length, 1);
    assert.match(manifest, /<uses-feature android:name="android\.hardware\.camera" android:required="false" \/>/);

    const hostXml = `<plist><dict>
      <!-- <key>MissingFromComment</key> -->
      <key>NSCameraUsageDescription</key><string>OK</string>
      <key>Nested</key><dict><key>NSFaceIDUsageDescription</key><string>NestedOnly</string></dict>
    </dict></plist>`;
    assert.deepEqual(
      checkHostInfoPlist(hostXml, {
        NSCameraUsageDescription: 'x',
        NSFaceIDUsageDescription: 'y',
        MissingFromComment: 'z',
      }),
      ['MissingFromComment', 'NSFaceIDUsageDescription'],
    );
  });

  test('helper predicates and missingPermissions', () => {
    assert.equal(isBakePermissionName('camera'), true);
    assert.equal(isBakePermissionName('other'), false);
    assert.equal(BAKE_PERMISSION_NAMES.length, Object.keys(BAKE_PERMISSIONS).length);
    assert.deepEqual(missingPermissions(['location', 'camera', 'camera'], ['camera']), ['location']);
  });
});
