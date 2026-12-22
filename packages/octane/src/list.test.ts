import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

test('a native Octane List drops old bindings on empty and binds fresh slots after growing again', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  const show = (data) =>
    root.render(List, { data, itemHeight: 40, initialCount: 2, style: { height: 80 }, renderItem });
  try {
    show(['a', 'b', 'c', 'd']);
    assert.deepEqual(shown.splice(0), ['a', 'b']);
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 0, position: 3 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown.splice(0), ['d']);
    show([]);
    assert.deepEqual(shown, []);
    show(['e', 'f', 'g', 'h']);
    assert.deepEqual(shown.splice(0), ['e', 'f']);
    root.dispatchEvent(bind, { slot: 0, position: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown, ['g']);
  } finally {
    root.unmount();
  }
});
