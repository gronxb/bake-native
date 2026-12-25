import { Platform } from '@bake-native/react';
import { KvStorage } from '../../native/kv-storage/KvStorage.native';
import { Lifecycle } from '../../native/lifecycle/Lifecycle.native';
import { Network } from '../../native/network/Network.native';
import { SecureStorage } from '../../native/secure-storage/SecureStorage.native';
import type { Host } from './host.ts';

const OS_NAMES: Record<string, string> = { ios: 'iOS', android: 'Android', macos: 'macOS', windows: 'Windows' };

export function deviceHost(): Host {
  return {
    settings: {
      get: (key) => KvStorage.getString(key),
      set: (key, value) => KvStorage.set(key, value),
      delete: (key) => KvStorage.delete(key),
    },
    secrets: {
      get: (key) => SecureStorage.getItem(key),
      set: (key, value) => SecureStorage.setItem(key, value),
      delete: (key) => SecureStorage.deleteItem(key),
    },
    network: {
      isConnected: () => Network.getState().then((state) => state.isConnected),
      onChange: (listener) => Network.onChange((state) => listener(state.isConnected)),
    },
    lifecycle: {
      current: () => Lifecycle.getState(),
      onChange: (listener) => Lifecycle.onStateChange(listener),
    },
    client: {
      os: OS_NAMES[Platform.OS] ?? null,
      deviceType: Platform.OS === 'ios' || Platform.OS === 'android' ? 'mobile' : 'desktop',
    },
  };
}
