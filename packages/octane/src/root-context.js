import { documentRoot } from '@bake-native/core/host';

// The TSRX compiler selects the web or universal context implementation.
// Native components and the adapter must use the same context identity.
const contexts = new WeakMap();
export function rootContext(createContext) {
  if (!contexts.has(createContext)) contexts.set(createContext, createContext(null));
  return contexts.get(createContext);
}

export function createAppStateHook(createContext, useContext) {
  const context = rootContext(createContext);
  return function useAppState() {
    return (useContext(context) ?? documentRoot()).appState;
  };
}
