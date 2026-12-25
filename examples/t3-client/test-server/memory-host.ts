import type { AppState, Host } from '../src/connection/host.ts';

export interface MemoryHost extends Host {
  readonly settingsMap: Map<string, string>;
  readonly secretsMap: Map<string, string>;
  setConnected(value: boolean): void;
  setAppState(value: AppState): void;
}

/** A device in memory. Pass the maps of an earlier one to start the app again with its data. */
export function memoryHost(saved?: Pick<MemoryHost, 'settingsMap' | 'secretsMap'>): MemoryHost {
  const settingsMap = saved?.settingsMap ?? new Map<string, string>();
  const secretsMap = saved?.secretsMap ?? new Map<string, string>();
  const networkListeners = new Set<(value: boolean) => void>();
  const stateListeners = new Set<(value: AppState) => void>();
  let connected = true;
  let appState: AppState = 'active';
  const listen = <A>(set: Set<A>, listener: A) => {
    set.add(listener);
    return () => void set.delete(listener);
  };
  return {
    settingsMap,
    secretsMap,
    settings: {
      get: (key) => settingsMap.get(key) ?? null,
      set: (key, value) => void settingsMap.set(key, value),
      delete: (key) => void settingsMap.delete(key),
    },
    secrets: {
      get: async (key) => secretsMap.get(key) ?? null,
      set: async (key, value) => {
        if (new TextEncoder().encode(value).length > 2560) throw new Error('E_ARGUMENT: more than 2560 bytes');
        secretsMap.set(key, value);
      },
      delete: async (key) => void secretsMap.delete(key),
    },
    network: { isConnected: async () => connected, onChange: (listener) => listen(networkListeners, listener) },
    lifecycle: { current: () => appState, onChange: (listener) => listen(stateListeners, listener) },
    client: { os: null, deviceType: 'desktop' },
    setConnected(value) {
      connected = value;
      for (const listener of networkListeners) listener(value);
    },
    setAppState(value) {
      appState = value;
      for (const listener of stateListeners) listener(value);
    },
  };
}
