// A text field's ref moves focus through the session, which commits it once (signal/focus-commit.test.ts).
import assert from 'node:assert/strict';
import { test } from 'vitest';

globalThis.__BAKE_TARGET__ = 'ios';
const { createElement: h, createRef, useState } = await import('react');
const { reactRenderer } = await import('./native-reconciler.js');
const { Pressable, View } = await import('./primitives.js');
const { TextInput } = await import('./components.js');
const { createMockHost, createSignalSession } = await import('@bake-native/core/host');
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

test('ref.focus() and ref.blur() are each followed by exactly one commit', async () => {
  const host = createMockHost();
  const session = createSignalSession({ ...host, platform: 'ios' });
  const element = (id) => ({ id, focus: () => session.focus(id), blur: () => session.blur(id) });
  const root = reactRenderer.createRoot({
    id: 'native',
    events: { classify: (name) => name === 'onClick' && { type: 'click', priority: 'discrete' } },
    updates: { classify: () => 'update' },
    getPublicInstance: (_, id) => element(id),
    prepareBatch: (_, batch) => ({ apply: () => session.applyBatch(batch, root, element) }),
  });
  const commits = async (run) => {
    await settle();
    const before = host._stats.commits;
    run();
    await settle();
    return host._stats.commits - before;
  };
  const field = createRef<any>();
  let alsoFocus = false;
  function App() {
    const [count, setCount] = useState(0);
    const onPress = () => {
      if (alsoFocus) field.current.focus();
      setCount(count + 1);
    };
    return h(View, null, h(TextInput, { ref: field }), h(Pressable, { onPress, 'aria-label': 'Pressed ' + count }));
  }
  root.render(() => h(App), {});
  try {
    assert.equal(await commits(() => field.current.focus()), 1);
    assert.equal(await commits(() => field.current.focus()), 0);
    assert.equal(await commits(() => field.current.blur()), 1);
    assert.equal(await commits(() => field.current.blur()), 0);
    const button = [...session.nodes.values()].find((rec) => rec.props?.role === 'button');
    const press = () => session.dispatchFromNative(root, element, null, session.keyForId(button.id), 'press', 0, '');
    assert.equal(await commits(press), 1);
    alsoFocus = true;
    assert.equal(await commits(press), 1, 'the update of the handler carries the focus');
    assert.equal(session.activeElementId, field.current.id);
  } finally {
    root.dispose();
  }
});
