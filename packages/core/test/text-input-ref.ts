import assert from 'node:assert/strict';
import type { TextInputHandle } from '@bake-native/core';
import { createTestHarness, TAG_ID } from '@bake-native/core/host';

export function checkInputRefs(renderer, TextInput, platform: 'ios' | 'android' | 'mac' | 'windows') {
  const harness = createTestHarness(renderer, {
    resolveRenderTarget: (Component, { props }) => ({ Component, props }),
  });
  try {
    for (const multiline of [false, true]) {
      for (const callback of [false, true]) {
        const ref = { current: null as TextInputHandle | null };
        const { host, unmount } = harness.render(TextInput, {
          platform,
          props: {
            multiline,
            ref: callback
              ? (node) => {
                  ref.current = node;
                }
              : ref,
          },
        });
        const field = host.root().children[0];
        assert.equal(field.kind, TAG_ID.TextInput);
        assert.ok(ref.current);
        ref.current.focus();
        assert.equal(field.focused, true);
        ref.current.blur();
        assert.equal(field.focused, false);
        unmount();
        assert.equal(ref.current, null);
      }
    }
  } finally {
    harness.cleanup();
  }
}
