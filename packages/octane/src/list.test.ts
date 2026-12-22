import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createTestRoot } from '../test/host-commands.js';
import { compileNative, loadPrimitives, primitiveModule } from '../test/native-templates.ts';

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

test('a suspended Octane sibling cannot discard the active List window or its bindings', async () => {
  const source = `
    import { use } from 'bake:renderer';
    import { List } from 'test:list';
    function Hold(props) @{
      if (props.wait) use(props.wait);
      <bake-text>ready</bake-text>
    }
    export function App(props) @{
      <>
      <List data={props.data} itemHeight={40} initialCount={2} style={{ height: 80 }} renderItem={props.renderItem} />
      @try {
        <Hold wait={props.wait} />
      } @pending {
        <bake-text>pending</bake-text>
      }
      </>
    }`;
  const code = compileNative(source, 'suspended-list.tsrx')
    .code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'test:list'", JSON.stringify(await primitiveModule('ios', 'list')));
  const { App } = await import('data:text/javascript,' + encodeURIComponent(code));
  const { root, commands } = createTestRoot();
  const shown = [];
  const renderItem = ({ item }) => {
    shown.push(item);
    return item;
  };
  try {
    root.render(App, { data: ['a', 'b', 'c', 'd', 'e'], renderItem });
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    root.dispatchEvent(bind, { slot: 1, position: 3 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown.splice(0), ['a', 'b', 'd']);
    commands.length = 0;
    const abandoned = root.prepare(App, { data: [], renderItem, wait: new Promise(() => {}) });
    assert.equal(abandoned.status, 'prepared');
    assert.equal(commands.length, 0);
    root.render(App, { data: ['a', 'b', 'c', 'd'], renderItem });
    assert.deepEqual(shown.splice(0), ['a', 'd']);
    root.dispatchEvent(bind, { slot: 1, position: 2 });
    await new Promise((resolve) => setImmediate(resolve));
    assert.deepEqual(shown, ['c']);
  } finally {
    root.unmount();
  }
});

test('a discarded renderSlot binder cannot replace the committed binder', async () => {
  const { List } = await loadPrimitives('ios', 'list');
  const { root, commands } = createTestRoot();
  const seen = [];
  const props = (name) => ({
    data: ['a', 'b', 'c'],
    itemHeight: 40,
    initialCount: 1,
    style: { height: 40 },
    renderItem: ({ item }) => item,
    renderSlot(initial, register) {
      register((row) => seen.push([name, row]));
      return String(initial);
    },
  });
  try {
    root.render(List, props('live'));
    const bind = commands.find((c) => c.type === 'onBind').listener.id;
    const attempt = root.prepare(List, props('discarded'));
    assert.equal(attempt.status, 'prepared');
    attempt.abort();
    root.dispatchEvent(bind, { slot: 0, position: 2 });
    assert.deepEqual(seen, [['live', 2]]);
  } finally {
    root.unmount();
  }
});
