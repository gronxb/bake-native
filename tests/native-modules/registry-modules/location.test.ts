// Web, webSpec glue, event refcounting, and hasNative() fail-closed tests for registry/modules/location.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = join(repo, 'registry/modules/location');
const specFile = 'Location.native.ts';

const raw: Record<string, any> = vi.hoisted(() => ({}));
vi.mock('@bake-native/core', async (original) => {
  const core: any = await original();
  return {
    ...core,
    registerWebModule(name: string, impl: unknown) {
      raw[name] = impl;
      core.registerWebModule(name, impl);
    },
  };
});

let location: any;
const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

function setNavigator(value: unknown) {
  Object.defineProperty(globalThis, 'navigator', { value, configurable: true, writable: true });
}

function restoreNavigator() {
  if (origNavigatorDesc) Object.defineProperty(globalThis, 'navigator', origNavigatorDesc);
  else delete (globalThis as any).navigator;
}

async function rejected(fn: () => Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await fn();
  } catch (e: any) {
    return { code: e?.code, message: e?.message };
  }
  assert.fail('expected rejection');
}

beforeAll(async () => {
  assert.equal(hasNative('Location'), false);
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/location/Location.web.ts');
  location = NativeModuleRegistry.getEnforcing('Location');
});

afterEach(() => {
  restoreNavigator();
});

describe('Location on web', () => {
  test('hasNative reports module and members after registration', () => {
    assert.equal(hasNative('Location'), true);
    assert.equal(hasNative('Location.getCurrentPosition'), true);
    assert.equal(hasNative('Location.configureWatch'), true);
    assert.equal(hasNative('Location.onLocation'), true);
    assert.equal(hasNative('Location.missing'), false);
  });

  test('fails closed with E_UNAVAILABLE when navigator.geolocation is absent', async () => {
    setNavigator({});
    assert.equal((await rejected(() => location.getCurrentPosition())).code, 'E_UNAVAILABLE');
    assert.throws(
      () => location.onLocation(() => {}),
      (e: any) => e?.code === 'E_UNAVAILABLE',
    );
  });

  test('getCurrentPosition maps coords, strips non-finite optional fields, and maps geolocation error codes', async () => {
    let seenOpts: PositionOptions | undefined;
    setNavigator({
      geolocation: {
        getCurrentPosition(ok: any, _err: any, opts: PositionOptions) {
          seenOpts = opts;
          ok({
            coords: {
              latitude: 37.7749,
              longitude: -122.4194,
              altitude: null,
              accuracy: 8.5,
              heading: NaN,
              speed: 1.25,
            },
            timestamp: 1700000000000,
          });
        },
      },
    });

    const pos = await location.getCurrentPosition({ accuracy: 'best', timeIntervalMs: 500 });
    assert.deepEqual(seenOpts, { enableHighAccuracy: true, maximumAge: 500 });
    assert.deepEqual(pos, {
      latitude: 37.7749,
      longitude: -122.4194,
      altitude: undefined,
      accuracy: 8.5,
      heading: undefined,
      speed: 1.25,
      timestamp: 1700000000000,
    });

    for (const [errCode, expected] of [
      [1, 'E_PERMISSION'],
      [2, 'E_UNAVAILABLE'],
      [3, 'E_FAILED'],
    ] as const) {
      setNavigator({
        geolocation: {
          getCurrentPosition(_ok: any, err: any) {
            err({ code: errCode, message: `err-${errCode}` });
          },
        },
      });
      assert.equal((await rejected(() => location.getCurrentPosition())).code, expected);
    }
  });

  test('configureWatch + onLocation refcounts watchers, emits coords, and clears watch on last unsubscribe', async () => {
    let watchCalls = 0;
    let clearedId: number | null = null;
    let seenOpts: PositionOptions | undefined;
    let pushPos: ((p: any) => void) | null = null;

    setNavigator({
      geolocation: {
        watchPosition(ok: any, _err: any, opts: PositionOptions) {
          watchCalls += 1;
          seenOpts = opts;
          pushPos = ok;
          return 77;
        },
        clearWatch(id: number) {
          clearedId = id;
        },
      },
    });

    await location.configureWatch({ accuracy: 'high', distanceInterval: 5, timeIntervalMs: 2000 });
    const a: any[] = [];
    const b: any[] = [];
    const stopA = location.onLocation((c: any) => a.push(c));
    const stopB = location.onLocation((c: any) => b.push(c));

    assert.equal(watchCalls, 1, 'watchPosition started only once for multiple subscribers');
    assert.deepEqual(seenOpts, { enableHighAccuracy: true, maximumAge: 2000 });

    pushPos!({
      coords: { latitude: 1.5, longitude: 2.5, altitude: 10, accuracy: 3, heading: 45, speed: 0 },
      timestamp: 12345,
    });
    assert.equal(a.length, 1);
    assert.equal(b.length, 1);
    assert.equal(a[0].latitude, 1.5);

    stopA();
    assert.equal(clearedId, null);
    stopB();
    stopB(); // idempotent
    assert.equal(clearedId, 77);
  });

  test('webSpec and raw implementation reject invalid arguments with E_ARGUMENT before availability checks', async () => {
    setNavigator({});
    assert.equal((await rejected(() => location.getCurrentPosition({ distanceInterval: -1 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => location.getCurrentPosition({ distanceInterval: NaN }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => location.getCurrentPosition({ timeIntervalMs: -5 }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => location.getCurrentPosition({ accuracy: 'ultra' }))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => location.configureWatch())).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => location.configureWatch({ timeIntervalMs: 1.5 }))).code, 'E_ARGUMENT');

    assert.equal((await rejected(() => raw.Location.configureWatch(null))).code, 'E_ARGUMENT');
    assert.equal((await rejected(() => raw.Location.getCurrentPosition({ accuracy: 'bogus' }))).code, 'E_ARGUMENT');
    assert.throws(
      () => location.onLocation('not-a-fn'),
      (e: any) => e?.code === 'E_ARGUMENT',
    );
  });
});
