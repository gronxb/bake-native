import type { Device } from '@e2e-dev/mobile';
import { expect, test, vi } from 'vitest';
import { androidScale, cssBox, cssScale } from './css-box.ts';

test('CSS geometry reads Android density once and leaves the native box untouched', async () => {
  const snapshot = vi.fn(async () => ({ coordinates: { unit: 'dp', pixelDensity: 2.625 } }));
  const device = { unstable_raw: { client: { capture: { snapshot } } } } as unknown as Device;
  const scale = await cssScale('android', device, { env: {} });
  expect(snapshot.mock.calls).toEqual([[{ coordinateUnit: 'dp' }]]);
  const raw = Object.freeze({ x: 63, y: 210, width: 162, height: 58 });
  expect(cssBox(raw, scale)).toEqual({ x: 24, y: 80, width: 162 / 2.625, height: 58 / 2.625 });
  expect(cssBox({ ...raw, width: 735 }, scale).width).toBe(280);
  for (const platform of ['web', 'ios', 'macos', 'windows']) {
    expect(cssBox(raw, await cssScale(platform))).toEqual(raw);
  }
});

test('a local capture reads only the assigned adb display', async () => {
  const shell = vi.fn(async () => 'Physical density: 420');
  const adb = vi.fn(() => ({ shell }));
  const env = { E2E_ADB_SERVER_SOCKET: 'tcp:127.0.0.1:5038', E2E_ANDROID_SERIAL: 'emulator-5586' };
  const scale = await cssScale('android', {} as Device, { env, adb });
  expect(scale).toBe(2.625);
  expect(adb.mock.calls).toEqual([[{ serial: env.E2E_ANDROID_SERIAL, server: env.E2E_ADB_SERVER_SOCKET }]]);
  expect(shell.mock.calls).toEqual([['wm density']]);
});

test('density overrides win and missing or invalid measurements fail closed', async () => {
  expect(androidScale('Physical density: 420')).toBe(2.625);
  expect(androidScale('Physical density: 420\nOverride density: 320')).toBe(2);
  expect(() => androidScale('')).toThrow();
  expect(() => androidScale('Physical density: 0')).toThrow();
  await expect(cssScale('android')).rejects.toThrow();
  const snapshot = async () => ({ coordinates: { unit: 'px' } });
  const device = { unstable_raw: { client: { capture: { snapshot } } } } as unknown as Device;
  await expect(cssScale('android', device, { env: {} })).rejects.toThrow();
});
