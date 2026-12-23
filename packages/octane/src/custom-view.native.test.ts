import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { octaneRenderer } from './octane-renderer.js';
import { loadPrimitives } from '../test/native-templates.ts';

test('CustomView sends customPayload, and refuses points with a hint to it', async () => {
  const { CustomView } = await loadPrimitives('ios', 'components');
  const render = (props: object) => {
    const bn = createMockHost();
    const signal = createSignalSession(bn);
    const element = (id: number) => ({ id });
    const root = octaneRenderer.createRoot(
      {
        id: 'native',
        signal,
        events: { classify: () => null },
        getPublicInstance: (_: unknown, id: number) => element(id),
        prepareBatch: (_: unknown, batch: object) => ({
          apply: () => signal.applyBatch(batch, root, element),
          abort() {},
        }),
      },
      { scheduleMicrotask: queueMicrotask },
    );
    signal.setHostContext(root, element);
    try {
      root.render(CustomView, props);
      return bn.root().children[0].customPayload;
    } finally {
      root.unmount();
      signal.dispose();
    }
  };
  assert.deepEqual(JSON.parse(render({ customTypeId: 201, customPayload: { points: [1, 2] } })), { points: [1, 2] });
  assert.throws(
    () => render({ customTypeId: 201, points: [1, 2] }),
    /`points` on an app-registered custom view .*customPayload/,
  );
});
