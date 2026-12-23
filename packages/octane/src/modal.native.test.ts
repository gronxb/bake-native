import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost, createSignalSession, HANDLER_DISMISS } from '@bake-native/core/host';
import { octaneRenderer } from './octane-renderer.js';
import { loadPrimitives } from '../test/native-templates.ts';

test('Octane Modal stays open across native requests when onRequestClose is the only handler', async () => {
  const { Modal } = await loadPrimitives('ios', 'components');
  const bn = createMockHost();
  const signal = createSignalSession(bn);
  const element = (id) => ({ id });
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      signal,
      events: {
        classify: (name) =>
          /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
      },
      getPublicInstance: (_, id) => element(id),
      prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, element), abort() {} }),
    },
    { scheduleMicrotask: queueMicrotask },
  );
  signal.setHostContext(root, element);
  const seen = [];
  try {
    root.render(Modal, { visible: true, onRequestClose: (event) => seen.push(event.type) });
    const modal = bn.root().children[0];
    assert.equal(modal.handlers, HANDLER_DISMISS);
    for (const [key, type] of [
      [0, 'closerequest'],
      [bn.key(bn.root()), 'closerequest'],
      [0, 'dismiss'],
      [bn.key(modal), 'dismiss'],
    ]) {
      assert.equal(signal.dispatchFromNative(root, element, null, key, type, 0, ''), 1);
      assert.equal(modal.modalOpen, true);
    }
    assert.deepEqual(seen, ['requestclose', 'requestclose', 'requestclose', 'dismiss']);
    assert.equal(bn._stats.hideOverlayCalls, 0);
  } finally {
    root.unmount();
    signal.dispose();
  }
});
