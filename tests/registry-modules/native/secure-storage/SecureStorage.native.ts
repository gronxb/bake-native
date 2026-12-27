// SecureStorage: small strings (tokens, keys) in the platform's secure store.
//
//   import { SecureStorage } from '../native/secure-storage/SecureStorage.native';
//   await SecureStorage.setItem('token', token);
//   const token = await SecureStorage.getItem('token');            // null when absent
//   const early = SecureStorage.getItemSync('token');              // after the first commit
//   await SecureStorage.deleteItem('token');
//
// The spec for SecureStorage.swift (iOS and macOS: Keychain generic passwords), SecureStorage.kt
// (Android: AES-GCM with an AndroidKeyStore key, in SharedPreferences), secure_storage.rs
// (Windows: Credential Manager, and an encrypted file for what it cannot hold) and SecureStorage.web.ts (rejects: browsers have no secure store).
//
// Moving from expo-secure-store: pass `format: 'expo-secure-store'` (with the same `service`
// expo's `keychainService` had, if any) to read and write the entries expo-secure-store wrote on
// existing installs. iOS: Keychain service `app` (`<service>:no-auth`, then the bare service), the
// key's UTF-8 bytes as account and generic attribute. Android: SharedPreferences `SecureStore`,
// key `<service>-<key>` (default service `key_v1`), expo's AES-GCM JSON envelope and its
// AndroidKeyStore alias. Entries expo wrote with `requireAuthentication` are not read (null).
//
// getItemSync runs on the JS thread and never waits for the main thread. Never call any member
// during render: the build-time bake has no native modules.
import { NativeModuleRegistry, type NativeModule } from '@bake-native/core';

/** When the value can be read (Apple; the Keychain's kSecAttrAccessible). Default `whenUnlocked`. */
export type SecureStorageAccessible =
  | 'whenUnlocked'
  | 'whenUnlockedThisDeviceOnly'
  | 'afterFirstUnlock'
  | 'afterFirstUnlockThisDeviceOnly'
  | 'whenPasscodeSetThisDeviceOnly';

/** The storage layout: the module's own (default), or expo-secure-store's (iOS and Android). */
export type SecureStorageFormat = 'bake' | 'expo-secure-store';

export interface SecureStorageOptions {
  /**
   * A namespace for the keys: the Keychain service (Apple), part of the preference key and of the
   * keystore alias (Android), the credential's target prefix (Windows). Default
   * `bakenative.secure-storage`, and on macOS and Windows, where all apps share one store,
   * `bakenative.secure-storage.<app id>`; with `format: 'expo-secure-store'`, expo's: `app` on iOS, `key_v1`
   * on Android.
   */
  service?: string;
  /** Apple only: when the value can be read. Applied when the value is written. */
  accessible?: SecureStorageAccessible;
  /** Apple only: a Keychain access group shared with the app's extensions (needs the entitlement). */
  accessGroup?: string;
  /** The layout to read and write. Windows has one layout and ignores it. */
  format?: SecureStorageFormat;
}

/**
 * Strings in the platform's secure store. It is for small secrets: larger data belongs in a file.
 * @throws E_ARGUMENT an empty key
 * @throws E_UNAVAILABLE the host has no secure store (the web)
 * @throws E_FAILED the store refused the operation (the message has its status)
 */
export interface SecureStorage extends NativeModule {
  /** The value stored under `key`, or null. */
  getItem(key: string, options?: SecureStorageOptions): Promise<string | null>;
  /** The same, synchronously, on the JS thread: for a read right after the first commit. */
  getItemSync(key: string, options?: SecureStorageOptions): string | null;
  /** Stores `value` under `key`, replacing an earlier value. */
  setItem(key: string, value: string, options?: SecureStorageOptions): Promise<void>;
  /** Removes `key`. Removing a key that is not there is not an error. */
  deleteItem(key: string, options?: SecureStorageOptions): Promise<void>;
}

export const SecureStorage = /* @__PURE__ */ NativeModuleRegistry.getEnforcing<SecureStorage>('SecureStorage');

declare module '@bake-native/core' {
  interface NativeModules {
    SecureStorage: SecureStorage;
  }
}
