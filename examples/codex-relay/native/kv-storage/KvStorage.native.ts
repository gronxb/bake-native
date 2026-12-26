// KvStorage: a synchronous key/value store of strings that survives app restarts, for settings,
// flags and small caches (the role react-native-mmkv plays in React Native apps).
//
//   import { KvStorage } from '../native/kv-storage/KvStorage.native';
//   KvStorage.set('theme', 'dark');
//   const theme = KvStorage.getString('theme');          // null when absent
//   KvStorage.contains('theme');                         // true
//   KvStorage.getAllKeys();                              // ['theme']
//   KvStorage.delete('theme');
//   KvStorage.clearAll();
//
// Named stores: every member takes `{ id }` last (default `default`); separate ids are separate
// stores. createKvStorage.ts next to this file binds one id:
//
//   import { createKvStorage } from '../native/kv-storage/createKvStorage';
//   const cache = createKvStorage({ id: 'cache' });
//   cache.set('etag', 'W/"1"');
//
// The spec for KvStorage.swift (iOS and macOS: UserDefaults, one suite per id), KvStorage.kt
// (Android: SharedPreferences, one file per id), kv_storage.rs (Windows: one JSON file per id in
// %LOCALAPPDATA%\BakeNative\apps\<app id>\kv-storage) and KvStorage.web.ts (localStorage, keys prefixed by the id). Values are strings
// only: store numbers and booleans as text, objects as JSON.
//
// Every member is synchronous and runs on the JS thread; none waits for the main thread. Never
// call one during render: the build-time bake has no native modules.
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

export interface KvStorageOptions {
  /**
   * The store: separate ids are separate stores. 1 to 64 characters of `A-Z a-z 0-9 . _ -`.
   * Default `default`.
   */
  id?: string;
}

/**
 * A synchronous key/value store of strings that persists across app restarts.
 * @throws E_ARGUMENT an empty key, or an id that is not 1 to 64 characters of `A-Z a-z 0-9 . _ -`
 * @throws E_UNAVAILABLE the host has no storage (a browser with storage disabled)
 * @throws E_FAILED the store could not be read or written (the message has the reason)
 */
export interface KvStorage extends NativeModule {
  /** The string stored under `key`, or null when there is none. */
  getString(key: string, options?: KvStorageOptions): string | null;
  /** Stores `value` under `key`, replacing an earlier value. */
  set(key: string, value: string, options?: KvStorageOptions): void;
  /** Removes `key`. Removing a key that is not there is not an error. */
  delete(key: string, options?: KvStorageOptions): void;
  /** Whether a value is stored under `key`. */
  contains(key: string, options?: KvStorageOptions): boolean;
  /** Every key of the store, sorted. */
  getAllKeys(options?: KvStorageOptions): string[];
  /** Removes every key of the store (other ids keep theirs). */
  clearAll(options?: KvStorageOptions): void;
}

export const KvStorage = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<KvStorage>('KvStorage');

declare module '@bake-native/core' {
  interface NativeModules {
    KvStorage: KvStorage;
  }
}
