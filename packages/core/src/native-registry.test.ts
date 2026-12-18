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
  const previous = (globalThis as any).__bnModules;
  try {
    (globalThis as any).__bnModules = { Greeter: { hello: (name: string) => 'Hi ' + name } };
    const { NativeModuleRegistry: registry } = await import(
      /* @vite-ignore */ new URL('./native.js?registry', import.meta.url).href
    );
    assert.equal(registry.get('Missing'), null);
    assert.throws(() => registry.getEnforcing('Missing'), { code: 'E_UNKNOWN_MODULE' });
    const greeter = registry.getEnforcing('Greeter');
    assert.equal(greeter.hello('Ada'), 'Hi Ada');
    assert.throws(() => greeter.lookup('42'), { code: 'E_UNKNOWN_FUNCTION' });
  } finally {
    if (previous === undefined) delete (globalThis as any).__bnModules;
    else (globalThis as any).__bnModules = previous;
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
  const prevModules = (globalThis as any).__bnModules;
  const prevProbe = (globalThis as any).__bakePrefetchProbe;
  try {
    (globalThis as any).__bnModules = { KvStorage: { getString: (k: string) => `val:${k}` } };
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
    if (prevModules === undefined) delete (globalThis as any).__bnModules;
    else (globalThis as any).__bnModules = prevModules;
    if (prevProbe === undefined) delete (globalThis as any).__bakePrefetchProbe;
    else (globalThis as any).__bakePrefetchProbe = prevProbe;
  }
});

test('Signal Engine __bn bridge resolves allowlists, constants, methods, and async wrappers without exposing a native global', async () => {
  const g = globalThis as any;
  const prev = {
    __bn: g.__bn,
    __bnAllowedModules: g.__bnAllowedModules,
    __bnAllowedMethods: g.__bnAllowedMethods,
    __bnModuleConstants: g.__bnModuleConstants,
    __bnFailedConstants: g.__bnFailedConstants,
  };
  const calls: Array<[string, string, unknown[]]> = [];
  try {
    g.__bn = {
      invokeModule(mod: string, method: string, args: unknown[]) {
        calls.push([mod, method, args]);
        if (mod === 'Broken' && method === 'badConst') {
          const e = new Error('const failed') as Error & { code?: string };
          e.code = 'E_CONST';
          throw e;
        }
        if (mod === 'Clipboard' && method === 'readText') return 'copied';
        return `${mod}.${method}(${args.join(',')})`;
      },
    };
    g.__bnAllowedModules = ['Clipboard', 'Catalog', 'Broken'];
    g.__bnAllowedMethods = { Catalog: ['currency', 'lookup'] };
    g.__bnModuleConstants = { Catalog: { currency: 'USD' } };
    g.__bnFailedConstants = { Broken: ['badConst'] };

    const { NativeModuleRegistry: registry, hasNative } = await import(
      /* @vite-ignore */ new URL('./native.js?signal-bridge', import.meta.url).href
    );

    assert.equal('native' in globalThis, false);
    assert.equal(hasNative('Unregistered'), false);
    assert.equal(registry.get('Unregistered'), null);
    assert.throws(() => registry.getEnforcing('Unregistered'), { code: 'E_UNKNOWN_MODULE' });

    assert.equal(hasNative('Catalog'), true);
    assert.equal(hasNative('Catalog.currency'), true);
    assert.equal(hasNative('Catalog.lookup'), true);
    assert.equal(hasNative('Catalog.missing'), false);
    const catalog = registry.getEnforcing('Catalog');
    assert.equal(catalog.currency, 'USD');
    assert.equal(catalog.lookup('42'), 'Catalog.lookup(42)');
    assert.throws(() => catalog.missing(), { code: 'E_UNKNOWN_FUNCTION' });

    const clipboard = registry.getEnforcing('Clipboard');
    assert.equal(await clipboard.readText(), 'copied');

    const broken = registry.getEnforcing('Broken');
    assert.throws(() => broken.badConst, { code: 'E_CONST' });
    assert.deepEqual(calls, [
      ['Catalog', 'lookup', ['42']],
      ['Clipboard', 'readText', []],
      ['Broken', 'badConst', []],
    ]);
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete g[k];
      else g[k] = v;
    }
  }
});
