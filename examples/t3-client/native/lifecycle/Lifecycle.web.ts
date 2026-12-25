// Lifecycle on the web: document.visibilityState, window focus/blur and visibilitychange listeners.
// Spec: Lifecycle.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { AppLifecycleState, Lifecycle } from './Lifecycle.native';

function currentState(): AppLifecycleState {
  const doc = globalThis.document;
  if (!doc) return 'active';
  if (doc.visibilityState === 'hidden') return 'background';
  if (typeof doc.hasFocus === 'function' && !doc.hasFocus()) return 'inactive';
  return 'active';
}

const web: Lifecycle = {
  getState() {
    return currentState();
  },

  onStateChange(listener) {
    let last = currentState();
    const notify = () => {
      const next = currentState();
      if (next === last) return;
      last = next;
      listener(next);
    };

    const doc = globalThis.document;
    const win = globalThis.window ?? globalThis;
    doc?.addEventListener?.('visibilitychange', notify);
    win?.addEventListener?.('focus', notify);
    win?.addEventListener?.('blur', notify);

    return () => {
      doc?.removeEventListener?.('visibilitychange', notify);
      win?.removeEventListener?.('focus', notify);
      win?.removeEventListener?.('blur', notify);
    };
  },
};

registerWebModule('Lifecycle', web);
