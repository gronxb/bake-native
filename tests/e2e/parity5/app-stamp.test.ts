// node --test tests/e2e/parity5/app-stamp.test.ts
// The iOS leg runs only on its own build: a stamp written at build time must be the installed
// app's, and another install (another lane, the catalog app) stops the run with a reason.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, vi } from 'vitest';
import { STAMP, checkInstalled, installedStamp, newStamp, stampedConfiguration, writeStamp } from './app-stamp.ts';

test('the build guard looks up the app in the leased simulator set', () => {
  vi.stubEnv('E2E_IOS_DEVICE_SET', '/tmp/simulator pool');
  try {
    const calls = [];
    installedStamp('LEASED', 'org.example.app', (command, args) => {
      calls.push([command, ...args]);
      throw new Error('not installed');
    });
    assert.deepEqual(calls, [
      ['xcrun', 'simctl', '--set', '/tmp/simulator pool', 'get_app_container', 'LEASED', 'org.example.app', 'app'],
    ]);
  } finally {
    vi.unstubAllEnvs();
  }
});

test("the installed app with this build's stamp passes; any other install stops the run", () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-stamp-'));
  try {
    const expected = join(dir, 'expected.txt');
    const stamp = writeStamp(dir, expected);
    assert.equal(readFileSync(join(dir, STAMP), 'utf8'), stamp);
    assert.equal(
      checkInstalled('UDID', 'bundle', expected, () => stamp),
      stamp,
    );
    assert.throws(() => checkInstalled('UDID', 'bundle', expected, () => newStamp()), /not this run's build/);
    assert.throws(() => checkInstalled('UDID', 'bundle', expected, () => null), /no parity5 stamp/);
    assert.throws(
      () => checkInstalled('UDID', 'bundle', join(dir, 'missing.txt'), () => stamp),
      /build the iOS app first/,
    );
    assert.notEqual(newStamp(), newStamp());
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a stamp says how the app was built; an older one does not', () => {
  assert.equal(stampedConfiguration(newStamp('Optimized')), 'optimized, DEBUG defined');
  assert.equal(stampedConfiguration(newStamp()), 'Debug');
  assert.equal(stampedConfiguration('2026-12-01T00:00:00.000Z pid 1 0123456789abcdef'), 'not named');
});

test('installedStamp reads the stamp in the app container simctl names', () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-stamp-'));
  try {
    const app = join(dir, 'iOSBrownfield.app');
    const bundle = join(app, 'OctaneBundle');
    mkdirSync(bundle, { recursive: true });
    writeStamp(bundle, join(dir, 'expected.txt'), 'build A');
    const calls = [];
    const exec = (cmd, args) => {
      calls.push([cmd, ...args]);
      return app + '\n';
    };
    assert.equal(installedStamp('UDID', 'com.bakenative.examples.brownfield', exec), 'build A');
    assert.deepEqual(calls[0], [
      'xcrun',
      'simctl',
      'get_app_container',
      'UDID',
      'com.bakenative.examples.brownfield',
      'app',
    ]);
    assert.equal(
      installedStamp('UDID', 'x', () => {
        throw new Error('not installed');
      }),
      null,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
