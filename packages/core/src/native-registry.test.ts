import assert from 'node:assert/strict';
import { test } from 'vitest';
import { NativeModuleRegistry, type NativeModule, registerWebModule } from '@bake-native/core';

interface Greeter extends NativeModule {
  hello(name: string): string;
  lookup(id: string): Promise<string>;
}

test('optional and required lookups see a later web registration and preserve call failures', async () => {
  assert.equal(NativeModuleRegistry.get<Greeter>('Greeter'), null);
  assert.throws(() => NativeModuleRegistry.getEnforcing<Greeter>('Greeter'), { code: 'E_UNAVAILABLE' });
  registerWebModule('Greeter', {
    hello: (name: string) => 'Hello ' + name,
    async lookup() {
      throw new Error('offline');
    },
  });
  const greeter = NativeModuleRegistry.getEnforcing<Greeter>('Greeter');
  assert.equal(greeter, NativeModuleRegistry.get<Greeter>('Greeter'));
  assert.equal(greeter.hello('Ada'), 'Hello Ada');
  await assert.rejects(greeter.lookup('42'), /offline/);
});

test('a host checks registration at lookup and a handwritten interface only at member access', async () => {
  const previous = globalThis.native;
  try {
    globalThis.native = { Greeter: { hello: (name: string) => 'Hi ' + name } };
    const { NativeModuleRegistry: registry } = await import(
      /* @vite-ignore */ new URL('./native.js?registry', import.meta.url).href
    );
    assert.equal(registry.get('Missing'), null);
    assert.throws(() => registry.getEnforcing('Missing'), { code: 'E_UNKNOWN_MODULE' });
    const greeter = registry.getEnforcing('Greeter');
    assert.equal(greeter.hello('Ada'), 'Hi Ada');
    assert.throws(() => greeter.lookup('42'), { code: 'E_UNKNOWN_FUNCTION' });
  } finally {
    if (previous === undefined) delete globalThis.native;
    else globalThis.native = previous;
  }
});

test('unsupported: noop returns a safe empty proxy on missing modules and rejects invalid options', async () => {
  interface OptionalHaptics extends NativeModule {
    impact(style?: string): void;
    onChange(listener: () => void): () => void;
  }
  assert.throws(() => NativeModuleRegistry.getEnforcing<OptionalHaptics>('NoopTest', { unsupported: 'throw' }), {
    code: 'E_UNAVAILABLE',
  });
  assert.throws(() => NativeModuleRegistry.getEnforcing<OptionalHaptics>('NoopTest', { unsupported: 'bogus' as any }), {
    code: 'E_ARGUMENT',
  });
  const proxy = NativeModuleRegistry.getEnforcing<OptionalHaptics>('NoopTest', { unsupported: 'noop' });
  assert.equal(proxy.impact('light'), undefined);
  const off = proxy.onChange(() => {});
  assert.equal(typeof off, 'function');
  assert.equal(off(), undefined);
  assert.equal('impact' in proxy, false);
  assert.deepEqual(Object.keys(proxy), []);
  assert.equal(Object.getOwnPropertyDescriptor(proxy, 'impact'), undefined);
  assert.equal((proxy as any).then, undefined);
  // Once registered later, the EXISTING noop proxy switches seamlessly to the real module implementation.
  let hits = 0;
  registerWebModule('NoopTest', { impact: () => void hits++ });
  proxy.impact('light');
  assert.equal(hits, 1);
  assert.equal('impact' in proxy, true);
  assert.deepEqual(Object.keys(proxy), ['impact']);
  const real = NativeModuleRegistry.getEnforcing<OptionalHaptics>('NoopTest', { unsupported: 'noop' });
  real.impact('light');
  assert.equal(hits, 2);
});

test('unsupported: noop still records first-screen bake reads during baking', async () => {
  await import('./bake-prelude.js');
  const { installBakeTraps, throwIfRead } = await import('./first-screen.js');
  const { NativeModuleRegistry: registry } = await import(
    /* @vite-ignore */ new URL('./native.js?bake-noop', import.meta.url).href
  );
  globalThis.__bakeBaking = true;
  const restore = installBakeTraps();
  try {
    const haptics = registry.getEnforcing('MissingBakeHaptics', { unsupported: 'noop' });
    throwIfRead();
    assert.equal(haptics.impact('light'), undefined);
  } finally {
    restore();
    delete globalThis.__bakeBaking;
  }
  assert.throws(
    throwIfRead,
    (e: any) => e.reads?.map((r: any) => r.what).join() === 'native.MissingBakeHaptics.impact',
  );
});

test('getEnforcing returns a deferred proxy during prefetch probing without dropping noop or registered modules', async () => {
  const prevNative = globalThis.native;
  const prevProbe = (globalThis as any).__bakePrefetchProbe;
  try {
    globalThis.native = { KvStorage: { getString: (k: string) => `val:${k}` } };
    (globalThis as any).__bakePrefetchProbe = true;
    const { NativeModuleRegistry: registry } = await import(
      /* @vite-ignore */ new URL('./native.js?prefetch-probe', import.meta.url).href
    );
    // Unregistered module handle succeeds at module top-level during prefetch probe.
    const custom = registry.getEnforcing('CustomNativeModule');
    assert.equal(registry.get('CustomNativeModule'), null);
    // Accessing a member on the unregistered module still throws so probes never bake undefined values.
    assert.throws(() => custom.readSecret(), { code: 'E_UNKNOWN_MODULE' });
    // Registered probe modules keep working normally.
    const kv = registry.getEnforcing('KvStorage');
    assert.equal(kv.getString('token'), 'val:token');
    // Explicit unsupported: 'noop' still returns a safe no-op proxy during prefetch probe.
    const optional = registry.getEnforcing('OptionalProbeHaptics', { unsupported: 'noop' });
    assert.equal(optional.impact('light'), undefined);
  } finally {
    if (prevNative === undefined) delete globalThis.native;
    else globalThis.native = prevNative;
    if (prevProbe === undefined) delete (globalThis as any).__bakePrefetchProbe;
    else (globalThis as any).__bakePrefetchProbe = prevProbe;
  }
});
