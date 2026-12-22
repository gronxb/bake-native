import { createAppStateBinding } from './app-state-binding.js';
import { detectOs } from './dimensions.js';
import { NativeModuleRegistry } from './native.js';

// BakeDialogs belongs to this document's Hermes realm. Capture the method
// while accepting the request so a queued dialog cannot switch hosts.
function alertHost() {
  const dialogs = NativeModuleRegistry.get('BakeDialogs');
  const method = (name) => (dialogs && name in dialogs ? dialogs[name] : undefined);
  return {
    os: detectOs(),
    showAlert: method('showAlert'),
    alert: method('alert') ?? globalThis.alert,
    confirm: method('confirm') ?? globalThis.confirm,
  };
}

export const { AppState, Alert, documentRoot, mountRootLifetime } = createAppStateBinding(
  globalThis,
  (error) => globalThis.console?.error?.(error),
  alertHost,
);
