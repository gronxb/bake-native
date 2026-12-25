// KvStorage on the web: window.localStorage (synchronous, kept across reloads and browser
// restarts), each store's keys prefixed with "bakenative.kv.<id>/" so stores and other code on the
// origin never see each other's keys. Spec: KvStorage.native.ts.
//
// The generated glue checks argument types before these run (E_ARGUMENT); the checks here make the
// implementation refuse the same calls when it is called directly. A browser that blocks storage
// (disabled site data, some private modes) fails with E_UNAVAILABLE, a full quota with E_FAILED:
// nothing is silently dropped.
import { registerWebModule } from '@bake-native/core';
import type { KvStorage, KvStorageOptions } from './KvStorage.native';

const ID = /^[A-Za-z0-9._-]{1,64}$/;

function failure(code: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, cause === undefined ? undefined : { cause }), { code });
}

function key(value: unknown): string {
  if (typeof value !== 'string') throw failure('E_ARGUMENT', `the key must be a string, got ${value === null ? 'null' : typeof value}`);
  if (value === '') throw failure('E_ARGUMENT', 'the key is empty');
  return value;
}

function text(value: unknown): string {
  if (typeof value !== 'string') throw failure('E_ARGUMENT', `the value must be a string, got ${value === null ? 'null' : typeof value} (store numbers and booleans as text, objects as JSON)`);
  return value;
}

/** The key prefix of the store `options` names. */
function prefix(options: KvStorageOptions | null | undefined): string {
  if (options != null && (typeof options !== 'object' || Array.isArray(options)))
    throw failure('E_ARGUMENT', `the options must be { id?: string }, got ${Array.isArray(options) ? 'array' : typeof options}`);
  const id = options?.id ?? 'default';
  if (typeof id !== 'string' || !ID.test(id))
    throw failure('E_ARGUMENT', `the id must be 1 to 64 characters of A-Z a-z 0-9 . _ -, got ${JSON.stringify(id)}`);
  return `bakenative.kv.${id}/`;
}

function storage(): Storage {
  let s: Storage | null | undefined;
  try {
    s = globalThis.localStorage;
  } catch (e) {
    throw failure('E_UNAVAILABLE', `this browser blocks localStorage (${(e as Error).message})`, e);
  }
  if (!s) throw failure('E_UNAVAILABLE', 'this environment has no localStorage');
  return s;
}

function storageError(action: string, e: unknown) {
  const name = (e as { name?: string } | null)?.name;
  const message = e instanceof Error ? e.message : String(e);
  if (name === 'SecurityError') return failure('E_UNAVAILABLE', `this browser blocks localStorage (${message})`, e);
  return failure('E_FAILED', `could not ${action}: ${message}`, e);
}

function keysOf(s: Storage, p: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < s.length; i++) {
    const k = s.key(i);
    if (k !== null && k.startsWith(p)) out.push(k.slice(p.length));
  }
  return out.sort();
}

const web: KvStorage = {
  getString(k, options) {
    const full = prefix(options) + key(k);
    const s = storage();
    try {
      return s.getItem(full);
    } catch (e) {
      throw storageError(`read "${k}"`, e);
    }
  },
  set(k, value, options) {
    const full = prefix(options) + key(k);
    const v = text(value);
    const s = storage();
    try {
      s.setItem(full, v);
    } catch (e) {
      throw storageError(`store "${k}"`, e);
    }
  },
  delete(k, options) {
    const full = prefix(options) + key(k);
    const s = storage();
    try {
      s.removeItem(full);
    } catch (e) {
      throw storageError(`delete "${k}"`, e);
    }
  },
  contains(k, options) {
    const full = prefix(options) + key(k);
    const s = storage();
    try {
      return s.getItem(full) !== null;
    } catch (e) {
      throw storageError(`read "${k}"`, e);
    }
  },
  getAllKeys(options) {
    const p = prefix(options);
    const s = storage();
    try {
      return keysOf(s, p);
    } catch (e) {
      throw storageError('list keys', e);
    }
  },
  clearAll(options) {
    const p = prefix(options);
    const s = storage();
    try {
      for (const k of keysOf(s, p)) s.removeItem(p + k);
    } catch (e) {
      throw storageError('clear store', e);
    }
  },
};

registerWebModule('KvStorage', web);
