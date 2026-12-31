import { createAppStateBinding } from './app-state-binding.js';
import { browserAlert } from './browser-alert.js';
import { detectOs } from './dimensions.js';
import { NativeModuleRegistry } from './native.js';

// A native bundle leaves the browser's dialogs out: naming them would bring in dialogs.js.
const WEB = typeof __BAKE_TARGET__ === 'undefined' || __BAKE_TARGET__ === 'web';

// BakeDialogs belongs to this document's Hermes realm. Capture the method
// while accepting the request so a queued dialog cannot switch hosts.
let nextDialog = 0;
function alertHost() {
  const dialogs = NativeModuleRegistry.get('BakeDialogs');
  const os = detectOs();
  if (WEB && !dialogs && os === 'web') {
    if (globalThis.document) return browserAlert(globalThis.document);
    return { alert: globalThis.alert, confirm: globalThis.confirm };
  }
  const method = (name) => (dialogs && name in dialogs ? dialogs[name] : undefined);
  const show = method('showAlert');
  const dismiss = method('dismissAlert');
  const id = String(++nextDialog);
  return {
    os,
    canPresent: method('canPresentAlert'),
    showAlert: show,
    dialogId: dismiss ? id : undefined,
    dismiss: dismiss && (() => dismiss(id)),
    alert: method('alert'),
    confirm: method('confirm'),
  };
}

export const { AppState, Alert, documentRoot, mountRootLifetime } = createAppStateBinding(
  globalThis,
  (error) => globalThis.console?.error?.(error),
  alertHost,
);
