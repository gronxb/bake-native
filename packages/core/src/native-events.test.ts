// Module events in @bake-native/octane: native.M.onX(listener) counts listeners per event, so the
// native source (the host's onX(true) / onX(false) switch) or the web implementation's onX(emit)
// runs once however many listeners there are, and stops after the last unsubscribe.
//   node --test packages/core/src/native-events.test.ts
import assert from 'node:assert/strict';
import { test } from 'vitest';

let fresh = 0;
/** native.js as a host with `installed` modules loads it (a fresh module instance each time). */
async function load(installed) {
  if (installed) globalThis.__bnModules = installed;
  else delete globalThis.__bnModules;
  globalThis.__bakeHostListeners = new Map();
  return import(/* @vite-ignore */ new URL(`./native.js?case=${fresh++}`, import.meta.url).href);
}
/** What the host runtime does with a host event: call its listeners. */
const deliver = (name, payload) => {
  for (const h of [...(globalThis.__bakeHostListeners.get(name) ?? [])]) h(payload);
};

test('the first listener starts the native source, the last unsubscribe stops it, once each', async () => {
  const calls = [];
  const { NativeModuleRegistry, __eventListenerCounts } = await load({
    Battery: { onLevel: (active) => calls.push(active), read: () => 1 },
  });
  const Battery = NativeModuleRegistry.getEnforcing('Battery');
  const a = [];
  const b = [];
  const offA = Battery.onLevel((v) => a.push(v));
  const offB = Battery.onLevel((v) => b.push(v));
  assert.deepEqual(calls, [true], 'one native subscribe for two listeners');
  assert.deepEqual(__eventListenerCounts(), { 'Battery.onLevel': 2 });
  deliver('Battery.onLevel', 40);
  assert.deepEqual([a, b], [[40], [40]]);
  offA();
  offA();
  assert.deepEqual(calls, [true], 'a listener left: still running (a second unsubscribe does nothing)');
  deliver('Battery.onLevel', 41);
  assert.deepEqual([a, b], [[40], [40, 41]]);
  offB();
  assert.deepEqual(calls, [true, false], 'the last unsubscribe stops the native source');
  assert.deepEqual(__eventListenerCounts(), {});
  deliver('Battery.onLevel', 42);
  assert.deepEqual([a, b], [[40], [40, 41]], 'no listener gets a value after unsubscribing');
  // Subscribing again starts it again.
  const offC = Battery.onLevel(() => {});
  assert.deepEqual(calls, [true, false, true]);
  offC();
  assert.deepEqual(calls, [true, false, true, false]);
  // Other members are untouched.
  assert.equal(Battery.read(), 1);
});

test('a failing native subscribe throws to the caller and leaves nothing subscribed', async () => {
  let fail = true;
  const calls = [];
  const { NativeModuleRegistry, __eventListenerCounts } = await load({
    Battery: {
      onLevel: (active) => {
        calls.push(active);
        if (fail) throw Object.assign(new Error('no sensor'), { code: 'E_UNAVAILABLE' });
      },
    },
  });
  const Battery = NativeModuleRegistry.getEnforcing('Battery');
  assert.throws(
    () => Battery.onLevel(() => {}),
    (e) => e.code === 'E_UNAVAILABLE',
  );
  assert.deepEqual(__eventListenerCounts(), {});
  assert.equal(globalThis.__bakeHostListeners.get('Battery.onLevel')?.size ?? 0, 0, 'the listener was removed again');
  fail = false;
  const off = Battery.onLevel(() => {});
  assert.deepEqual(calls, [true, true], 'the next listener tries again');
  off();
  assert.deepEqual(calls, [true, true, false]);
});

test('a listener must be a function', async () => {
  const { NativeModuleRegistry } = await load({ Battery: { onLevel: () => {} } });
  const Battery = NativeModuleRegistry.getEnforcing('Battery');
  assert.throws(
    () => Battery.onLevel(42),
    (e) => e.code === 'E_ARGUMENT' && /expected a listener function/.test(e.message),
  );
});

test("the web: the module's onX(emit) starts once and its own unsubscribe stops it", async () => {
  const { NativeModuleRegistry, registerWebModule } = await load(undefined);
  let started = 0;
  let stopped = 0;
  let emit = null;
  registerWebModule('Battery', {
    onLevel(e) {
      started++;
      emit = e;
      return () => {
        stopped++;
        emit = null;
      };
    },
  });
  const Battery = NativeModuleRegistry.getEnforcing('Battery');
  const a = [];
  const b = [];
  const offA = Battery.onLevel((v) => a.push(v));
  const offB = Battery.onLevel((v) => b.push(v));
  assert.equal(started, 1);
  emit(7);
  assert.deepEqual([a, b], [[7], [7]]);
  offA();
  emit(8);
  assert.deepEqual([a, b], [[7], [7, 8]]);
  offB();
  assert.equal(stopped, 1);
  assert.equal(emit, null);
});

test('a member named like an event but not a function is returned as is', async () => {
  const { NativeModuleRegistry } = await load({ M: { onlyValue: 3, onX: 5 } });
  const M = NativeModuleRegistry.getEnforcing('M');
  assert.equal(M.onlyValue, 3);
  assert.equal(M.onX, 5);
});
