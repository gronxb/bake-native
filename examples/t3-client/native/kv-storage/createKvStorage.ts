// createKvStorage({ id }): a KvStorage bound to one named store, so call sites do not repeat
// `{ id }`. Plain JS over the module (KvStorage.native.ts): every call is the module's own, with
// its argument checks and errors, on every target.
//
//   import { createKvStorage } from '../native/kv-storage/createKvStorage';
//   const settings = createKvStorage();                  // the `default` store
//   const cache = createKvStorage({ id: 'cache' });       // a separate store
//   cache.set('etag', 'W/"1"');
//   cache.getString('etag');                              // 'W/"1"'
//   settings.getString('etag');                           // null
import { KvStorage } from './KvStorage.native';

export interface KvStorageInstance {
  /** The store's id. */
  readonly id: string;
  getString(key: string): string | null;
  set(key: string, value: string): void;
  delete(key: string): void;
  contains(key: string): boolean;
  getAllKeys(): string[];
  clearAll(): void;
}

const ID = /^[A-Za-z0-9._-]{1,64}$/;

/** A KvStorage bound to the store `id` (default `default`). Throws E_ARGUMENT for a bad id. */
export function createKvStorage(config: { id?: string } = {}): KvStorageInstance {
  if (config === null || typeof config !== 'object' || Array.isArray(config))
    throw Object.assign(new Error('createKvStorage: expected { id?: string }'), { code: 'E_ARGUMENT' });
  const id = config.id ?? 'default';
  if (typeof id !== 'string' || !ID.test(id))
    throw Object.assign(
      new Error(`createKvStorage: the id must be 1 to 64 characters of A-Z a-z 0-9 . _ -, got ${JSON.stringify(id)}`),
      { code: 'E_ARGUMENT' },
    );
  const options = { id };
  return {
    id,
    getString: (key) => KvStorage.getString(key, options),
    set: (key, value) => KvStorage.set(key, value, options),
    delete: (key) => KvStorage.delete(key, options),
    contains: (key) => KvStorage.contains(key, options),
    getAllKeys: () => KvStorage.getAllKeys(options),
    clearAll: () => KvStorage.clearAll(options),
  };
}
