// Web + spec contract tests for registry/modules/screen-utils.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../..', import.meta.url));
const dir = join(repo, 'registry/modules/screen-utils');
const specFile = 'ScreenUtils.native.ts';

let screenMod: any;
let origNavDesc: PropertyDescriptor | undefined;
let origScreenDesc: PropertyDescriptor | undefined;

beforeAll(async () => {
  origNavDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  origScreenDesc = Object.getOwnPropertyDescriptor(globalThis, 'screen');
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/screen-utils/ScreenUtils.web.ts');
  screenMod = NativeModuleRegistry.getEnforcing('ScreenUtils');
});

afterEach(async () => {
  await screenMod.setKeepAwake(false).catch(() => {});
  if (origNavDesc) Object.defineProperty(globalThis, 'navigator', origNavDesc);
  if (origScreenDesc) Object.defineProperty(globalThis, 'screen', origScreenDesc);
  else delete (globalThis as any).screen;
});

describe('ScreenUtils registry module on web', () => {
  test('hasNative reports ScreenUtils and all declared members', () => {
    assert.equal(hasNative('ScreenUtils'), true);
    for (const member of [
      'setKeepAwake',
      'getBrightness',
      'setBrightness',
      'getOrientation',
      'lockOrientation',
      'unlockOrientation',
      'preventScreenCapture',
      'onOrientationChange',
    ]) {
      assert.equal(hasNative(`ScreenUtils.${member}`), true, member);
    }
    assert.equal(hasNative('ScreenUtils.unknown'), false);
  });

  test('setKeepAwake acquires, is idempotent, re-acquires after browser release, and fails closed when unavailable', async () => {
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true });
    await assert.rejects(() => screenMod.setKeepAwake(true), { code: 'E_UNAVAILABLE' });
    // Disabling while inactive is a no-op.
    await screenMod.setKeepAwake(false);

    let requests = 0;
    let releases = 0;
    let currentSentinel: { released: boolean; release: () => Promise<void> } | null = null;
    Object.defineProperty(globalThis, 'navigator', {
      value: {
        wakeLock: {
          request: async (kind: string) => {
            assert.equal(kind, 'screen');
            requests++;
            const s = {
              released: false,
              release: async () => {
                releases++;
                s.released = true;
              },
            };
            currentSentinel = s;
            return s;
          },
        },
      },
      configurable: true,
    });

    await screenMod.setKeepAwake(true);
    await screenMod.setKeepAwake(true);
    assert.equal(requests, 1);

    // Simulate OS/tab hiding releasing the sentinel automatically: next setKeepAwake(true) must re-request!
    currentSentinel!.released = true;
    await screenMod.setKeepAwake(true);
    assert.equal(requests, 2);

    await screenMod.setKeepAwake(false);
    await screenMod.setKeepAwake(false);
    assert.equal(releases, 1);
  });

  test('brightness and preventScreenCapture fail closed with E_ARGUMENT / E_UNAVAILABLE', async () => {
    await assert.rejects(() => screenMod.getBrightness(), { code: 'E_UNAVAILABLE' });
    for (const bad of [-0.1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(() => screenMod.setBrightness(bad), { code: 'E_ARGUMENT' });
    }
    await assert.rejects(() => screenMod.setBrightness(0.5), { code: 'E_UNAVAILABLE' });
    await assert.rejects(() => screenMod.preventScreenCapture(true), { code: 'E_UNAVAILABLE' });
  });

  test('orientation reading, locking, unlocking, and onOrientationChange subscription', async () => {
    const locked: string[] = [];
    let unlocked = 0;
    const listeners = new Set<() => void>();
    const fakeOri = {
      type: 'portrait-primary',
      lock: async (v: string) => {
        locked.push(v);
      },
      unlock: () => {
        unlocked++;
      },
      addEventListener: (_t: string, fn: () => void) => listeners.add(fn),
      removeEventListener: (_t: string, fn: () => void) => listeners.delete(fn),
    };
    Object.defineProperty(globalThis, 'screen', { value: { orientation: fakeOri }, configurable: true });

    assert.equal(await screenMod.getOrientation(), 'portrait');
    fakeOri.type = 'portrait-secondary';
    assert.equal(await screenMod.getOrientation(), 'portraitUpsideDown');
    fakeOri.type = 'landscape-primary';
    assert.equal(await screenMod.getOrientation(), 'landscapeLeft');
    fakeOri.type = 'landscape-secondary';
    assert.equal(await screenMod.getOrientation(), 'landscapeRight');

    for (const [input, expected] of [
      ['default', 'any'],
      ['all', 'any'],
      ['portrait', 'portrait'],
      ['landscape', 'landscape'],
      ['landscapeLeft', 'landscape-primary'],
      ['landscapeRight', 'landscape-secondary'],
    ] as const) {
      await screenMod.lockOrientation(input);
      assert.equal(locked.at(-1), expected);
    }
    await screenMod.unlockOrientation();
    assert.equal(unlocked, 1);

    await assert.rejects(() => screenMod.lockOrientation('invalid'), { code: 'E_ARGUMENT' });

    const seen: string[] = [];
    const off = screenMod.onOrientationChange((o: string) => seen.push(o));
    fakeOri.type = 'portrait-primary';
    for (const fn of listeners) fn();
    off();
    fakeOri.type = 'landscape-primary';
    for (const fn of listeners) fn();
    assert.deepEqual(seen, ['portrait']);

    // Missing lock API fails closed with E_UNAVAILABLE.
    Object.defineProperty(globalThis, 'screen', { value: {}, configurable: true });
    await assert.rejects(() => screenMod.lockOrientation('portrait'), { code: 'E_UNAVAILABLE' });
  });
});
