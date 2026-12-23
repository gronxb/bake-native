import { onTestFinished } from 'vitest';
import { createSignalSession } from '@bake-native/core/host';
import { reactRenderer } from '@bake-native/react/renderer';
import { installElementApi } from '../../core/src/element-api.js';

// Supply a recording host to the same React adapter and event dispatcher as a native bundle.
export function nativeHost(bn) {
  const previous = globalThis.__bn;
  globalThis.__bn = bn;
  const signal = createSignalSession(bn);
  const elements = new Map();
  function element(id) {
    if (id == null) return null;
    if (!elements.has(id)) elements.set(id, Object.assign(Object.create(api.proto), { id }));
    return elements.get(id);
  }
  const api = installElementApi(
    {
      __bakeElement(op, id, key, enabled) {
        if (op !== 6) throw new Error('Unexpected element operation ' + op);
        if (enabled) signal.registerRefListener(id, key);
        else signal.unregisterRefListener(id, key);
      },
    },
    element,
  );
  signal.setRefListenerRunner(api.runRefListeners);
  const root = reactRenderer.createRoot({
    id: 'native',
    signal,
    events: {
      classify: (name) => ({ type: name === 'onPress' ? 'click' : name.slice(2).toLowerCase(), priority: 'discrete' }),
    },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => element(id),
    hasPublicInstance: (id) => elements.has(id),
    prepareBatch: (_, batch) => ({
      apply() {
        for (const c of batch.commands)
          if (c.op === 'destroy') {
            api.destroyRefListeners(c.id);
            elements.delete(c.id);
          }
        signal.applyBatch(batch, root, element);
      },
    }),
  });
  signal.setHostContext(root, element);
  onTestFinished(() => {
    root.dispose();
    signal.dispose();
    globalThis.__bn = previous;
  });
  function App({ child }) {
    return child;
  }
  return {
    render: (child) => root.render(App, { child }),
    dispatch: (key, type, payload = 0, extra = '') =>
      signal.dispatchFromNative(root, element, null, key, type, payload, extra),
  };
}
