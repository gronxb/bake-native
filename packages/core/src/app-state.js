import { createAppStateBinding } from './app-state-binding.js';

export const { AppState, documentRoot, mountRootLifetime } = createAppStateBinding(globalThis, (error) =>
  globalThis.console?.error?.(error),
);
