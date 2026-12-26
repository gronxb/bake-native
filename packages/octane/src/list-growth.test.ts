import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from '@bake-native/core/host';
import { createOctaneSignalAdapter } from '@bake-native/octane/signal';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

const rows = Array.from({ length: 200 }, (_, id) => `row-${id}`);
const settled = () => new Promise((resolve) => setImmediate(resolve));

test('a native Octane List shows more rows than initialCount once the host needs them', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  try {
    root.render(List, { data: rows, itemHeight: 20, initialCount: 3, style: { height: 600 }, renderItem });
    assert.deepEqual(shown.splice(0), rows.slice(0, 3));
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 29, position: 29 });
    await settled();
    assert.deepEqual(shown.splice(0), rows.slice(3, 38));
    root.dispatchEvent(bind, { slot: 29, position: 150 });
    await settled();
    assert.deepEqual(shown, ['row-150']);
  } finally {
    root.unmount();
  }
});

test('a signal list gets more slots than poolSize once the host needs them', () => {
  const bn = createMockHost();
  const adapter = createOctaneSignalAdapter(bn);
  adapter.hydrateRoot(() =>
    adapter.list({
      data: rows,
      itemHeight: 20,
      poolSize: 3,
      renderSlot: (row, data) => {
        const text = adapter.createSignal(data[row()]);
        row.subscribe((index) => text.set(data[index]));
        return adapter.element('Text', { text });
      },
    }),
  );
  const list = bn.root().children[0];
  const [first] = list.children;
  const bind = (slot, row) => adapter.dispatch(bn.key(list), 'bind', slot * 16777216 + row);
  const texts = () => list.children.map((slot) => slot.children[0].text);
  bind(29, 29);
  assert.deepEqual(texts(), rows.slice(0, 38));
  assert.equal(list.children[0], first);
  bind(29, 150);
  assert.equal(texts()[29], 'row-150');
  assert.equal(list.children.length, 38);
});
