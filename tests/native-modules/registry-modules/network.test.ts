// Web, webSpec glue, event refcounting, and hasNative() fail-closed tests for registry/modules/network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { NativeModuleRegistry, hasNative, webSpec } from '@bake-native/core';
import { parseModuleSpec, webSpec as webGlue } from '../../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../../', import.meta.url));
const dir = join(repo, 'registry/modules/network');
const specFile = 'Network.native.ts';

let network: any;
const origNavigatorDesc = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const origAddListenerDesc = Object.getOwnPropertyDescriptor(globalThis, 'addEventListener');
const origRemoveListenerDesc = Object.getOwnPropertyDescriptor(globalThis, 'removeEventListener');

function setGlobal(name: string, value: unknown) {
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
}

function restoreGlobals() {
  for (const [name, desc] of [
    ['navigator', origNavigatorDesc],
    ['addEventListener', origAddListenerDesc],
    ['removeEventListener', origRemoveListenerDesc],
  ] as const) {
    if (desc) Object.defineProperty(globalThis, name, desc);
    else delete (globalThis as any)[name];
  }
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
  assert.equal(hasNative('Network'), false);
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../../registry/modules/network/Network.web.ts');
  network = NativeModuleRegistry.getEnforcing('Network');
});

afterEach(() => {
  restoreGlobals();
});

describe('Network on web', () => {
  test('hasNative reports module and members after registration', () => {
    assert.equal(hasNative('Network'), true);
    assert.equal(hasNative('Network.getState'), true);
    assert.equal(hasNative('Network.onChange'), true);
    assert.equal(hasNative('Network.missing'), false);
  });

  test('fails closed when navigator or navigator.onLine is missing', async () => {
    setGlobal('navigator', undefined);
    assert.deepEqual(await network.getState(), {
      isConnected: false,
      isInternetReachable: false,
      connectionType: 'unknown',
    });

    setGlobal('navigator', {});
    assert.deepEqual(await network.getState(), {
      isConnected: false,
      isInternetReachable: false,
      connectionType: 'unknown',
    });
  });

  test('maps navigator.onLine and Network Information connection types accurately', async () => {
    setGlobal('navigator', { onLine: false, connection: { type: 'wifi' } });
    assert.deepEqual(await network.getState(), {
      isConnected: false,
      isInternetReachable: false,
      connectionType: 'none',
    });

    const cases: [string | undefined, { isConnected: boolean; isInternetReachable: boolean; connectionType: string }][] = [
      ['wifi', { isConnected: true, isInternetReachable: true, connectionType: 'wifi' }],
      ['cellular', { isConnected: true, isInternetReachable: true, connectionType: 'cellular' }],
      ['ethernet', { isConnected: true, isInternetReachable: true, connectionType: 'ethernet' }],
      ['bluetooth', { isConnected: true, isInternetReachable: true, connectionType: 'other' }],
      ['unknown', { isConnected: true, isInternetReachable: true, connectionType: 'unknown' }],
      [undefined, { isConnected: true, isInternetReachable: true, connectionType: 'unknown' }],
      ['none', { isConnected: false, isInternetReachable: false, connectionType: 'none' }],
    ];
    for (const [type, expected] of cases) {
      setGlobal('navigator', { onLine: true, connection: type === undefined ? undefined : { type } });
      assert.deepEqual(await network.getState(), expected, `type=${String(type)}`);
    }
  });

  test('onChange refcounts listeners, dispatches online/offline/connection changes, and cleans up', () => {
    const winListeners = new Map<string, Set<() => void>>();
    const connListeners = new Map<string, Set<() => void>>();
    let online = true;
    const conn = {
      type: 'wifi',
      addEventListener(type: string, fn: () => void) {
        if (!connListeners.has(type)) connListeners.set(type, new Set());
        connListeners.get(type)!.add(fn);
      },
      removeEventListener(type: string, fn: () => void) {
        connListeners.get(type)?.delete(fn);
      },
    };
    setGlobal('navigator', {
      get onLine() {
        return online;
      },
      connection: conn,
    });
    setGlobal('addEventListener', (type: string, fn: () => void) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type)!.add(fn);
    });
    setGlobal('removeEventListener', (type: string, fn: () => void) => {
      winListeners.get(type)?.delete(fn);
    });

    const a: any[] = [];
    const b: any[] = [];
    const stopA = network.onChange((s: any) => a.push(s));
    const stopB = network.onChange((s: any) => b.push(s));

    assert.equal(winListeners.get('online')?.size, 1, 'underlying source started only once');
    assert.equal(winListeners.get('offline')?.size, 1);
    assert.equal(connListeners.get('change')?.size, 1);

    online = false;
    for (const fn of winListeners.get('offline') ?? []) fn();
    assert.equal(a.length, 1);
    assert.equal(b.length, 1);
    assert.deepEqual(a[0], { isConnected: false, isInternetReachable: false, connectionType: 'none' });

    stopA();
    assert.equal(connListeners.get('change')?.size, 1, 'source stays active until last listener unsubscribes');

    online = true;
    conn.type = 'cellular';
    for (const fn of connListeners.get('change') ?? []) fn();
    assert.equal(a.length, 1);
    assert.equal(b.length, 2);
    assert.deepEqual(b[1], { isConnected: true, isInternetReachable: true, connectionType: 'cellular' });

    stopB();
    stopB(); // idempotent
    assert.equal(winListeners.get('online')?.size, 0);
    assert.equal(winListeners.get('offline')?.size, 0);
    assert.equal(connListeners.get('change')?.size, 0);
  });

  test('rejects invalid arguments with E_ARGUMENT', async () => {
    assert.equal((await rejected(() => network.getState('extra'))).code, 'E_ARGUMENT');
    assert.throws(
      () => network.onChange('not-a-function'),
      (e: any) => e?.code === 'E_ARGUMENT',
    );
  });
});
