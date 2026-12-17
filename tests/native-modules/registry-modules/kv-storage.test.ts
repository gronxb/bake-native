import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { parseModuleSpec, webSpec as generateWebSpec } from '../../../packages/codegen/src/index.ts';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const specPath = resolve(repo, 'registry/modules/kv-storage/KvStorage.native.ts');
const spec = parseModuleSpec(readFileSync(specPath, 'utf8'), 'KvStorage.native.ts');
const specGlueBody = generateWebSpec(spec).replace(/^import .*$/m, '');

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(String(key), String(value));
  }
}

const saved = new Map<string, PropertyDescriptor | undefined>();

function defineLocalStorage(desc: PropertyDescriptor): void {
  if (!saved.has('localStorage')) saved.set('localStorage', Object.getOwnPropertyDescriptor(globalThis, 'localStorage'));
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, ...desc });
}

function restoreGlobals(): void {
  for (const [key, desc] of saved.entries()) {
    if (desc) Object.defineProperty(globalThis, key, desc);
    else delete (globalThis as Record<string, unknown>)[key];
  }
  saved.clear();
}

async function loadKvStorage() {
  vi.resetModules();
  const core = await import('@bake-native/core');
  new Function('webSpec', specGlueBody)(core.webSpec);
  await import('../../../registry/modules/kv-storage/KvStorage.web.ts');
  const mod = await import('../../../registry/modules/kv-storage/KvStorage.native.ts');
  const helper = await import('../../../registry/modules/kv-storage/createKvStorage.ts');
  return { KvStorage: mod.KvStorage, createKvStorage: helper.createKvStorage, core };
}

describe('KvStorage web module', () => {
  let backing: MemoryStorage;

  beforeEach(() => {
    restoreGlobals();
    backing = new MemoryStorage();
    defineLocalStorage({ value: backing, writable: true });
  });

  afterEach(() => {
    restoreGlobals();
  });

  test('set, getString, contains, delete, getAllKeys, clearAll and store isolation', async () => {
    const { KvStorage } = await loadKvStorage();

    // Unrelated origin keys in localStorage must remain untouched and invisible.
    backing.setItem('other.app.key', 'keep-me');

    expect(KvStorage.getString('theme')).toBeNull();
    expect(KvStorage.contains('theme')).toBe(false);

    KvStorage.set('theme', 'dark ✓');
    expect(KvStorage.getString('theme')).toBe('dark ✓');
    expect(KvStorage.contains('theme')).toBe(true);
    expect(backing.getItem('bakenative.kv.default/theme')).toBe('dark ✓');

    // Empty string is a valid stored value (distinct from null).
    KvStorage.set('theme', '');
    expect(KvStorage.getString('theme')).toBe('');
    expect(KvStorage.contains('theme')).toBe(true);

    KvStorage.set('b', '2');
    KvStorage.set('a', '1');
    KvStorage.set('a', 'c1', { id: 'cache' });
    expect(KvStorage.getAllKeys()).toEqual(['a', 'b', 'theme']);
    expect(KvStorage.getAllKeys({ id: 'cache' })).toEqual(['a']);
    expect(KvStorage.getString('a', { id: 'cache' })).toBe('c1');

    KvStorage.delete('theme');
    expect(KvStorage.getString('theme')).toBeNull();
    expect(KvStorage.contains('theme')).toBe(false);
    KvStorage.delete('theme'); // absent: no-op

    KvStorage.clearAll();
    expect(KvStorage.getAllKeys()).toEqual([]);
    expect(KvStorage.getString('a', { id: 'cache' })).toBe('c1');
    expect(backing.getItem('other.app.key')).toBe('keep-me');
  });

  test('createKvStorage binds an id and validates config fail-closed', async () => {
    const { createKvStorage } = await loadKvStorage();

    const def = createKvStorage();
    const cache = createKvStorage({ id: 'a.b_c-1' });
    expect(def.id).toBe('default');
    expect(cache.id).toBe('a.b_c-1');

    def.set('k', 'default-val');
    cache.set('k', 'cache-val');
    expect(def.getString('k')).toBe('default-val');
    expect(cache.getString('k')).toBe('cache-val');
    expect(cache.contains('k')).toBe(true);
    expect(cache.getAllKeys()).toEqual(['k']);

    cache.delete('k');
    expect(cache.getString('k')).toBeNull();
    expect(def.getString('k')).toBe('default-val');

    cache.set('x', '1');
    cache.clearAll();
    expect(cache.getAllKeys()).toEqual([]);
    expect(def.getString('k')).toBe('default-val');

    for (const bad of [null, [] as unknown as { id?: string }, 'bad' as unknown as { id?: string }]) {
      expect(() => createKvStorage(bad as { id?: string })).toThrowError(
        expect.objectContaining({ code: 'E_ARGUMENT' }),
      );
    }
    for (const badId of ['', 'a/b', 'has space', 'x'.repeat(65), 123 as unknown as string]) {
      expect(() => createKvStorage({ id: badId })).toThrowError(
        expect.objectContaining({ code: 'E_ARGUMENT' }),
      );
    }
  });

  test('missing, blocked, and failing localStorage fail closed with documented codes', async () => {
    const { KvStorage } = await loadKvStorage();

    // Missing localStorage -> E_UNAVAILABLE
    defineLocalStorage({ value: undefined, writable: true });
    expect(() => KvStorage.getString('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.set('k', 'v')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.delete('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.contains('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.getAllKeys()).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.clearAll()).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));

    // Throwing localStorage getter -> E_UNAVAILABLE
    defineLocalStorage({
      get() {
        throw Object.assign(new Error('Access denied'), { name: 'SecurityError' });
      },
    });
    expect(() => KvStorage.getString('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));

    // Storage methods throwing SecurityError -> E_UNAVAILABLE
    const secErr = () => Object.assign(new Error('Blocked by policy'), { name: 'SecurityError' });
    defineLocalStorage({
      value: {
        get length() {
          throw secErr();
        },
        getItem() {
          throw secErr();
        },
        setItem() {
          throw secErr();
        },
        removeItem() {
          throw secErr();
        },
        key() {
          throw secErr();
        },
        clear() {},
      },
      writable: true,
    });
    expect(() => KvStorage.getString('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.set('k', 'v')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.delete('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.contains('k')).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.getAllKeys()).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));
    expect(() => KvStorage.clearAll()).toThrowError(expect.objectContaining({ code: 'E_UNAVAILABLE' }));

    // QuotaExceededError on setItem -> E_FAILED
    defineLocalStorage({
      value: {
        length: 0,
        getItem: () => null,
        setItem() {
          throw Object.assign(new Error('Quota exceeded'), { name: 'QuotaExceededError' });
        },
        removeItem() {},
        key: () => null,
        clear() {},
      },
      writable: true,
    });
    expect(() => KvStorage.set('k', 'v')).toThrowError(expect.objectContaining({ code: 'E_FAILED' }));
  });

  test('invalid arguments are rejected with E_ARGUMENT through generated webSpec', async () => {
    const { KvStorage } = await loadKvStorage();
    const raw = KvStorage as unknown as Record<string, (...args: unknown[]) => unknown>;

    const badCalls: Array<[string, unknown[]]> = [
      ['getString', []],
      ['getString', ['']],
      ['getString', [123]],
      ['getString', ['k', 'not-an-object']],
      ['getString', ['k', { id: 42 }]],
      ['getString', ['k', { id: '' }]],
      ['getString', ['k', { id: 'a/b' }]],
      ['getString', ['k', { id: 'x'.repeat(65) }]],
      ['getString', ['k', { id: 'ok' }, 'extra']],
      ['set', ['k']],
      ['set', ['', 'v']],
      ['set', ['k', 123]],
      ['set', ['k', null]],
      ['set', ['k', 'v', { id: 'bad/id' }]],
      ['delete', ['']],
      ['delete', [null]],
      ['delete', ['k', { id: 'bad/id' }]],
      ['contains', ['']],
      ['contains', [false]],
      ['getAllKeys', [{ id: 'a/b' }]],
      ['getAllKeys', [{ id: 'default' }, 'extra']],
      ['clearAll', [{ id: '' }]],
      ['clearAll', ['bad']],
    ];

    for (const [method, args] of badCalls) {
      expect(() => raw[method](...args), `${method}(${JSON.stringify(args)})`).toThrowError(
        expect.objectContaining({ code: 'E_ARGUMENT' }),
      );
    }

    // 64-char id is accepted.
    expect(KvStorage.getAllKeys({ id: 'x'.repeat(64) })).toEqual([]);
  });

  test('hasNative and proxy fail closed for unknown and Object.prototype members', async () => {
    const { KvStorage, core } = await loadKvStorage();

    expect(core.hasNative('KvStorage')).toBe(true);
    for (const member of spec.members) {
      expect(core.hasNative(`KvStorage.${member.name}`)).toBe(true);
    }
    for (const bad of ['noSuchMember', 'toString', 'valueOf', 'constructor', 'hasOwnProperty']) {
      expect(core.hasNative(`KvStorage.${bad}`)).toBe(false);
    }
    expect(() => (KvStorage as unknown as Record<string, unknown>).noSuchMember).toThrowError(
      expect.objectContaining({ code: 'E_UNKNOWN_FUNCTION' }),
    );
  });
});
