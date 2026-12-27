import { expect, test } from 'vitest';
import { BAKE_PERMISSION_NAMES, desktopPermissionKey, resolvePermissions } from '../src/index.ts';

const desktop = (config: object) => resolvePermissions({ targets: ['mac', 'windows'], ...config } as any);

test('what a name needs in the app, by target', () => {
  const needs = (target: 'mac' | 'windows') =>
    BAKE_PERMISSION_NAMES.filter((name) => desktopPermissionKey(target, name));
  expect(BAKE_PERMISSION_NAMES.filter((name) => !needs('mac').includes(name))).toEqual(['notifications', 'biometrics']);
  expect(needs('windows')).toEqual(['camera', 'microphone', 'location', 'locationAlways']);
});

test('an entry without a desktop part counts for macOS and Windows', () => {
  const { mac, windows } = desktop({
    shared: { microphone: 'Record.', camera: { usage: 'Scan.', ios: 'Scan a receipt.', android: false } },
  });
  expect(mac!.infoPlist).toEqual({ NSMicrophoneUsageDescription: 'Record.', NSCameraUsageDescription: 'Scan.' });
  expect(windows!.capabilities).toEqual(['microphone', 'webcam']);
});

test('`mac` has its own text, and `false` leaves out one target only', () => {
  const { mac, windows } = desktop({
    shared: { camera: { usage: 'Scan.', mac: 'Scan with the Mac.', windows: false } },
  });
  expect(mac!.infoPlist).toEqual({ NSCameraUsageDescription: 'Scan with the Mac.' });
  expect([windows!.declared, windows!.refused, windows!.capabilities]).toEqual([[], ['camera'], []]);
  expect(desktop({ shared: { camera: { mac: false } } }).windows!.declared).toEqual(['camera']);
});

test('an entry of `targets` replaces the shared one', () => {
  const { mac, windows } = desktop({
    shared: { microphone: 'Record.' },
    mac: { permissions: { microphone: false } },
    windows: { permissions: { camera: true } },
  });
  expect([mac!.declared, mac!.refused, mac!.entitlements]).toEqual([[], ['microphone'], []]);
  expect(windows!.declared).toEqual(['camera', 'microphone']);
});

test('macOS wants a text where it has a key, and Windows never', () => {
  expect(() => desktop({ shared: { camera: true } })).toThrow(
    /permissions\.camera: macOS requires .*NSCameraUsage.*mac: false/,
  );
  expect(desktop({ shared: { notifications: true, biometrics: true } }).mac!.infoPlist).toEqual({});
  expect(resolvePermissions({ targets: ['windows'], shared: { camera: true } }).windows!.capabilities).toEqual([
    'webcam',
  ]);
});

test('macOS shows one text for the location: that of `location`', () => {
  const both = { locationAlways: 'Track a run.', location: 'Find shops.' };
  expect(desktop({ shared: both }).mac!.infoPlist).toEqual({ NSLocationUsageDescription: 'Find shops.' });
  expect(desktop({ shared: { locationAlways: 'Track a run.' } }).mac!.infoPlist).toEqual({
    NSLocationUsageDescription: 'Track a run.',
  });
});

test('a text for the location that macOS cannot show is named, with the one that it shows', () => {
  const notes = (shared: object, mac = {}) => desktop({ shared, mac: { permissions: mac } }).mac!.notes;
  expect(notes({ location: 'Find shops.', locationAlways: 'Track a run.' })).toEqual([
    'macOS has one text for the location: it shows that of `permissions.location` ("Find shops."), ' +
      'and never that of `permissions.locationAlways` ("Track a run.").',
  ]);
  expect(notes({ location: 'Find shops.', locationAlways: { mac: ' Find shops. ', ios: 'Track a run.' } })).toEqual([]);
  expect(notes({ location: 'Find shops.', locationAlways: true })).toEqual([]);
  expect(notes({ location: 'Find shops.', locationAlways: 'Track.' }, { locationAlways: false })).toEqual([]);
  expect(notes({ locationAlways: 'Track a run.' })).toEqual([]);
});

test('an app without desktop targets gets nothing for them', () => {
  const found = resolvePermissions({ targets: ['ios'], shared: { camera: 'Scan.' } });
  expect(found).not.toHaveProperty('mac');
  expect(found).not.toHaveProperty('windows');
});
