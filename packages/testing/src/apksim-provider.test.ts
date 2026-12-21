import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  createApksimAndroidProvider,
  isApksimDevicePool,
  isApksimSerial,
  normalizeApksimSerials,
} from './apksim-provider.ts';

test('isApksimSerial recognizes apksim:<instance> and rejects empty or non-apksim serials', () => {
  assert.equal(isApksimSerial('apksim:bake-spike'), true);
  assert.equal(isApksimSerial(' apksim:worker-1 '), true);
  assert.equal(isApksimSerial('apksim:'), false);
  assert.equal(isApksimSerial('emulator-5560'), false);
  assert.equal(isApksimSerial('127.0.0.1:5590'), false);
  assert.equal(isApksimSerial(''), false);
});

test('isApksimDevicePool requires every entry to be an apksim serial', () => {
  assert.equal(isApksimDevicePool('apksim:a'), true);
  assert.equal(isApksimDevicePool(['apksim:a', 'apksim:b']), true);
  assert.equal(isApksimDevicePool(['apksim:a', 'emulator-5560']), false);
  assert.equal(isApksimDevicePool('emulator-5560'), false);
  assert.equal(isApksimDevicePool(undefined), false);
});

test('normalizeApksimSerials splits csv strings and rejects invalid serials', () => {
  assert.deepEqual(normalizeApksimSerials('apksim:a, apksim:b'), ['apksim:a', 'apksim:b']);
  assert.deepEqual(normalizeApksimSerials(['apksim:one']), ['apksim:one']);
  assert.throws(() => normalizeApksimSerials(''), /at least one apksim:<instance> serial/);
  assert.throws(() => normalizeApksimSerials('emulator-5560'), /expected apksim:<instance> serial/);
});

test('createApksimAndroidProvider rejects non-android platforms and out-of-range slots', async () => {
  const provider = createApksimAndroidProvider(
    { serials: ['apksim:w1'] },
    {
      rpcProtocolVersion: 1,
      resolveBinary: () => 'agent-device',
      formatCliArgs: () => [],
    },
  );
  assert.equal(provider.name, 'apksim-android');
  await assert.rejects(
    () => provider.acquire({ platform: 'ios', slot: 0, slots: 1, targetName: 'ios', env: {}, log: () => {} }),
    /serves android targets, not ios/,
  );
  await assert.rejects(
    () => provider.acquire({ platform: 'android', slot: 1, slots: 2, targetName: 'android', env: {}, log: () => {} }),
    /only 1 apksim serial\(s\) were provided/,
  );
});
