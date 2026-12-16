import assert from 'node:assert/strict';
import { test } from 'vitest';
import { majorVersion, osMajor } from './os-version.ts';

const source = (device?: { osVersion?: string }) => ({
  client: { devices: { capabilities: async () => ({ device }) } },
});

test('the major release is the first number of the version', () => {
  assert.equal(majorVersion('18.1'), 18);
  assert.equal(majorVersion('26'), 26);
  assert.equal(majorVersion(' 27.2.1 '), 27);
});

test('a missing or malformed version throws instead of guessing', () => {
  for (const version of [undefined, '', 'iOS 18', '18.x', 'latest']) {
    assert.throws(() => majorVersion(version), /Expected an OS version/);
  }
});

test("the version is the one the session's own device reports", async () => {
  assert.equal(await osMajor(source({ osVersion: '18.1' })), 18);
  assert.equal(await osMajor(source({ osVersion: '27.2' })), 27);
});

test('a session that reports no device, or a device with no version, fails the test', async () => {
  await assert.rejects(osMajor(source()), /reported no device/);
  await assert.rejects(osMajor(source({})), /Expected an OS version/);
});
