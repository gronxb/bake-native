// The kv-storage registry module (registry/modules/kv-storage) on the web, as an app runs it: the
// spec, the web glue bake build generates from it (argument checks, E_ARGUMENT), the localStorage
// implementation behind it, and createKvStorage. The native implementations' own tests are next to
// them (KvStorageTests.swift, KvStorageTest.kt, kv_storage.rs #[cfg(test)]).
//   pnpm vitest run tests/kv-storage
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeAll, describe, test, vi } from 'vitest';
import { NativeModuleRegistry, webSpec } from '@bake-native/core';
import { classify, parseModuleSpec, platformsOf, webSpec as webGlue } from '../../packages/codegen/src/index.ts';

const repo = fileURLToPath(new URL('../../', import.meta.url));
const dir = join(repo, 'registry/modules/kv-storage');
const specFile = 'KvStorage.native.ts';

// The raw implementation, as KvStorage.web.ts registers it (before the glue wraps it).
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
// Lazy getter so KvStorage resolves after KvStorage.web.ts registers the web module in beforeAll.
vi.mock('../../registry/modules/kv-storage/KvStorage.native', async () => {
  const { NativeModuleRegistry } = await import('@bake-native/core');
  return {
    get KvStorage() {
      return NativeModuleRegistry.getEnforcing('KvStorage');
    },
  };
});

/** window.localStorage as a browser has it (key order is insertion order, as in Chromium). */
class MemoryStorage {
  map = new Map<string, string>();
  quota = Infinity;
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return [...this.map.keys()][i] ?? null;
  }
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    if (String(v).length > this.quota)
      throw Object.assign(new Error("Failed to execute 'setItem' on 'Storage': quota exceeded"), {
        name: 'QuotaExceededError',
      });
    this.map.set(String(k), String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}

let storage: MemoryStorage;
const setStorage = (get: () => unknown) =>
  Object.defineProperty(globalThis, 'localStorage', { get, configurable: true });

let kv: any;
let createKvStorage: any;

beforeAll(async () => {
  storage = new MemoryStorage();
  setStorage(() => storage);
  // The glue bake build writes next to the app (.bake/native/web/KvStorageSpec.js), evaluated
  // against @bake-native/core's webSpec.
  const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
  new Function('webSpec', webGlue(spec).replace(/^import .*$/m, ''))(webSpec);
  await import('../../registry/modules/kv-storage/KvStorage.web.ts');
  ({ createKvStorage } = await import('../../registry/modules/kv-storage/createKvStorage.ts'));
  kv = NativeModuleRegistry.getEnforcing('KvStorage');
});

afterEach(() => {
  storage = new MemoryStorage();
  setStorage(() => storage);
});

/** The error `fn` throws: { code, message }. */
function thrown(fn: () => unknown): { code: string; message: string } {
  try {
    fn();
  } catch (e: any) {
    return { code: e.code, message: e.message };
  }
  assert.fail('did not throw');
}

describe('the spec', () => {
  test('six synchronous members, an optional { id } last, the error codes', () => {
    const spec = parseModuleSpec(readFileSync(join(dir, specFile), 'utf8'), specFile);
    assert.equal(spec.name, 'KvStorage');
    assert.deepEqual(
      spec.members.map((m: any) => [m.name, m.kind, m.params.map((p: any) => p.name + (p.optional ? '?' : ''))]),
      [
        ['getString', 'function', ['key', 'options?']],
        ['set', 'function', ['key', 'value', 'options?']],
        ['delete', 'function', ['key', 'options?']],
        ['contains', 'function', ['key', 'options?']],
        ['getAllKeys', 'function', ['options?']],
        ['clearAll', 'function', ['options?']],
      ],
    );
    assert.deepEqual(
      spec.members.map((m: any) => m.returns),
      [
        { t: 'nullable', of: { t: 'string' } },
        { t: 'void' },
        { t: 'void' },
        { t: 'boolean' },
        { t: 'array', of: { t: 'string' } },
        { t: 'void' },
      ],
    );
    assert.deepEqual(
      spec.throws.map((t: string) => t.split(' ')[0]),
      ['E_ARGUMENT', 'E_UNAVAILABLE', 'E_FAILED'],
    );
  });

  test('every target has an implementation; a target without one fails the build, never a stub', () => {
    const files = readdirSync(dir)
      .filter((f) => f !== 'module.json')
      .map((path) => ({ path, ...classify(path) }));
    assert.deepEqual(platformsOf(files), ['web', 'ios', 'android', 'mac', 'windows']);
    assert.equal(classify('createKvStorage.ts').role, 'doc'); // goes with every target
    assert.deepEqual(
      files
        .filter((f) => f.role === 'test')
        .map((f) => f.path)
        .sort(),
      ['KvStorageTest.kt', 'KvStorageTests.swift'],
    );
    // The registry's capability rule: without kv_storage.rs, Windows is not a platform of the
    // module, and bake build refuses a Windows bundle that calls it (module-kv-storage).
    assert.deepEqual(platformsOf(files.filter((f) => f.path !== 'kv_storage.rs')), ['web', 'ios', 'android', 'mac']);
  });
});

describe('KvStorage on the web', () => {
  test('a missing key reads as null; set, getString, contains, delete', () => {
    assert.equal(kv.getString('theme'), null);
    assert.equal(kv.contains('theme'), false);
    assert.equal(kv.set('theme', 'dark ✓'), undefined);
    assert.equal(kv.getString('theme'), 'dark ✓');
    assert.equal(kv.contains('theme'), true);
    kv.set('theme', 'light');
    assert.equal(kv.getString('theme'), 'light');
    kv.set('theme', '');
    assert.equal(kv.getString('theme'), '');
    assert.equal(kv.contains('theme'), true);
    kv.delete('theme');
    assert.equal(kv.getString('theme'), null);
    assert.equal(kv.contains('theme'), false);
    kv.delete('theme'); // absent: not an error
  });

  test('keys live in localStorage under the store prefix; other keys of the origin are not the store', () => {
    storage.setItem('someone-else', 'x');
    kv.set('b', '2');
    kv.set('a', '1');
    kv.set('a/with/slashes', '3');
    assert.equal(storage.getItem('bakenative.kv.default/a'), '1');
    assert.deepEqual(kv.getAllKeys(), ['a', 'a/with/slashes', 'b']);
    kv.clearAll();
    assert.deepEqual(kv.getAllKeys(), []);
    assert.equal(storage.getItem('someone-else'), 'x');
  });

  test('ids are separate stores', () => {
    kv.set('k', 'default');
    kv.set('k', 'cache', { id: 'cache' });
    kv.set('only-here', '1', { id: 'cache' });
    assert.equal(kv.getString('k'), 'default');
    assert.equal(kv.getString('k', { id: 'cache' }), 'cache');
    assert.equal(kv.getString('k', { id: 'default' }), 'default');
    assert.equal(kv.getString('k', {}), 'default');
    assert.equal(kv.getString('k', null), 'default');
    assert.equal(kv.contains('only-here'), false);
    assert.deepEqual(kv.getAllKeys({ id: 'cache' }), ['k', 'only-here']);
    kv.clearAll({ id: 'cache' });
    assert.deepEqual(kv.getAllKeys({ id: 'cache' }), []);
    assert.equal(kv.getString('k'), 'default');
  });

  test('values persist: the store is localStorage itself, nothing is kept in memory', () => {
    kv.set('session', 'abc');
    // The next launch: a page that finds the same localStorage.
    const next = new MemoryStorage();
    for (const [k, v] of storage.map) next.setItem(k, v);
    storage = next;
    assert.equal(kv.getString('session'), 'abc');
    // What an earlier launch wrote is read as is.
    storage.setItem('bakenative.kv.prefs/lang', 'ko');
    assert.equal(kv.getString('lang', { id: 'prefs' }), 'ko');
    assert.deepEqual(kv.getAllKeys({ id: 'prefs' }), ['lang']);
  });
});

describe('KvStorage fails closed on the web', () => {
  test('the glue refuses wrong types before the implementation runs (E_ARGUMENT)', () => {
    const cases: [string, unknown[], string][] = [
      ['getString', [], 'KvStorage.getString: argument 0: expected string, got undefined'],
      ['getString', [1], 'KvStorage.getString: argument 0: expected string, got number 1'],
      ['getString', [null], 'KvStorage.getString: argument 0: expected string, got null'],
      ['set', ['k'], 'KvStorage.set: argument 1: expected string, got undefined'],
      ['set', ['k', 1], 'KvStorage.set: argument 1: expected string, got number 1'],
      ['set', ['k', true], 'KvStorage.set: argument 1: expected string, got boolean true'],
      ['set', ['k', null], 'KvStorage.set: argument 1: expected string, got null'],
      ['set', ['k', { a: 1 }], 'KvStorage.set: argument 1: expected string, got object'],
      ['set', ['k', 'v', 'cache'], 'KvStorage.set: argument 2: expected { id?: string | null }, got string "cache"'],
      ['contains', [['k']], 'KvStorage.contains: argument 0: expected string, got array'],
      [
        'getAllKeys',
        [{ id: 3 }],
        'KvStorage.getAllKeys: argument 0: KvStorageOptions: field "id" expected string, got number 3',
      ],
      ['clearAll', [{}, 1], 'KvStorage.clearAll: expected at most 1 argument, got 2'],
      ['delete', ['k', {}, 1], 'KvStorage.delete: expected at most 2 arguments, got 3'],
    ];
    storage.setItem('bakenative.kv.default/k', 'kept');
    for (const [member, args, message] of cases) {
      assert.deepEqual(
        thrown(() => kv[member](...args)),
        { code: 'E_ARGUMENT', message },
        `${member}(${JSON.stringify(args)})`,
      );
    }
    assert.equal(kv.getString('k'), 'kept', 'no refused call wrote anything');
  });

  test('an empty key and a bad id are refused (E_ARGUMENT)', () => {
    assert.deepEqual(
      thrown(() => kv.getString('')),
      { code: 'E_ARGUMENT', message: 'KvStorage.getString: the key is empty' },
    );
    assert.deepEqual(
      thrown(() => kv.set('', 'v')),
      { code: 'E_ARGUMENT', message: 'KvStorage.set: the key is empty' },
    );
    for (const id of ['', 'a/b', 'a b', 'é', 'x'.repeat(65)]) {
      const e = thrown(() => kv.getAllKeys({ id }));
      assert.equal(e.code, 'E_ARGUMENT', id);
      assert.match(e.message, /^KvStorage\.getAllKeys: the id must be 1 to 64 characters of A-Z a-z 0-9 \. _ -, got /);
    }
    assert.deepEqual(kv.getAllKeys({ id: 'x'.repeat(64) }), []);
    assert.deepEqual(kv.getAllKeys({ id: 'A-z_0.9' }), []);
    assert.equal(storage.length, 0);
  });

  test('the implementation itself refuses wrong types too (called without the glue)', () => {
    const impl = raw.KvStorage;
    assert.ok(impl, 'KvStorage.web.ts registered KvStorage');
    assert.deepEqual(
      thrown(() => impl.getString(1)),
      { code: 'E_ARGUMENT', message: 'the key must be a string, got number' },
    );
    assert.deepEqual(
      thrown(() => impl.set('k', 5)),
      {
        code: 'E_ARGUMENT',
        message: 'the value must be a string, got number (store numbers and booleans as text, objects as JSON)',
      },
    );
    assert.deepEqual(thrown(() => impl.set('k', null)).code, 'E_ARGUMENT');
    assert.deepEqual(thrown(() => impl.getAllKeys('cache')).code, 'E_ARGUMENT');
    assert.deepEqual(thrown(() => impl.getAllKeys([])).code, 'E_ARGUMENT');
    assert.deepEqual(thrown(() => impl.getAllKeys({ id: 7 })).code, 'E_ARGUMENT');
    assert.equal(storage.length, 0, 'nothing was coerced and stored');
  });

  test('no storage is E_UNAVAILABLE, a full one E_FAILED: nothing is dropped silently', () => {
    setStorage(() => {
      throw Object.assign(new Error('The operation is insecure.'), { name: 'SecurityError' });
    });
    assert.deepEqual(
      thrown(() => kv.getString('k')),
      {
        code: 'E_UNAVAILABLE',
        message: 'KvStorage.getString: this browser blocks localStorage (The operation is insecure.)',
      },
    );
    assert.equal(thrown(() => kv.set('k', 'v')).code, 'E_UNAVAILABLE');
    // A bad call is still the caller's error first.
    assert.equal(thrown(() => kv.set('', 'v')).code, 'E_ARGUMENT');
    assert.equal(thrown(() => raw.KvStorage.getString(1)).code, 'E_ARGUMENT');
    setStorage(() => undefined);
    assert.deepEqual(
      thrown(() => kv.getAllKeys()),
      {
        code: 'E_UNAVAILABLE',
        message: 'KvStorage.getAllKeys: this environment has no localStorage',
      },
    );
    storage = new MemoryStorage();
    storage.quota = 3;
    setStorage(() => storage);
    const e = thrown(() => kv.set('big', 'too long'));
    assert.equal(e.code, 'E_FAILED');
    assert.match(e.message, /^KvStorage\.set: could not store "big": .*quota exceeded/);
    assert.equal(kv.getString('big'), null);
  });
});

describe('createKvStorage', () => {
  test('binds one id; the default store is `default`', () => {
    const cache = createKvStorage({ id: 'cache' });
    const settings = createKvStorage();
    assert.equal(cache.id, 'cache');
    assert.equal(settings.id, 'default');
    cache.set('etag', 'W/"1"');
    settings.set('theme', 'dark');
    assert.equal(cache.getString('etag'), 'W/"1"');
    assert.equal(settings.getString('etag'), null);
    assert.equal(cache.contains('etag'), true);
    assert.deepEqual(cache.getAllKeys(), ['etag']);
    assert.equal(kv.getString('etag', { id: 'cache' }), 'W/"1"');
    cache.delete('etag');
    assert.equal(cache.getString('etag'), null);
    cache.set('x', '1');
    cache.clearAll();
    assert.deepEqual(cache.getAllKeys(), []);
    assert.equal(settings.getString('theme'), 'dark');
  });

  test('refuses a bad id at creation, and bad calls as the module does', () => {
    for (const config of [{ id: '' }, { id: 'a/b' }, { id: 1 }, null, 'cache', []]) {
      assert.equal(thrown(() => createKvStorage(config)).code, 'E_ARGUMENT', JSON.stringify(config));
    }
    const s = createKvStorage({ id: 'ok' });
    assert.deepEqual(
      thrown(() => s.set('k', 1)),
      {
        code: 'E_ARGUMENT',
        message: 'KvStorage.set: argument 1: expected string, got number 1',
      },
    );
    assert.deepEqual(thrown(() => s.getString(undefined)).code, 'E_ARGUMENT');
  });
});
