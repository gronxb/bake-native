import { createContext, use } from 'react';

// An injected signal host may have neither the build target nor a global bridge.
export const DirectHost = createContext(false);
export function useNativeHost() {
  if (typeof __BAKE_TARGET__ !== 'undefined') return __BAKE_TARGET__ !== 'web';
  return typeof globalThis.__bn !== 'undefined' || use(DirectHost);
}
