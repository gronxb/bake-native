// A List slot that gets another row while the press of its old row shows.
import assert from 'node:assert/strict';
import { describe, test } from 'vitest';
import { createMockHost, createSignalSession, STYLE_KEY } from '@bake-native/core/host';
import { createTestRoot } from '../test/host-commands.js';
import { compileNative, primitiveModule } from '../test/native-templates.ts';

const names = Array.from({ length: 100 }, (_, index) => 'row ' + index);

async function loadApp() {
  const source = `
    import { List } from 'test:list';
    import { Pressable } from 'test:components';
    function Row(props) @{
      <Pressable
        onPressIn={() => props.log.push('in ' + props.item)}
        onPressOut={() => props.log.push('out ' + props.item)}
        style={({ pressed }) => ({ opacity: pressed ? 0.5 : 1 })}
      ><bake-text>{props.item}</bake-text></Pressable>
    }
    export function App(props) @{
      <Pressable onPressIn={() => props.log.push('in page')} onPressOut={() => props.log.push('out page')}>
        <List
          data={props.data}
          itemHeight={40}
          initialCount={3}
          recycleItems={props.recycleItems}
          style={props.ownHeight ? { height: 120 } : undefined}
          keyExtractor={(name) => name}
          renderItem={({ item }) => <Row item={item} log={props.log} />}
        />
      </Pressable>
    }`;
  const code = compileNative(source, 'list-press.tsrx')
    .code.replaceAll("'bake:renderer'", JSON.stringify(import.meta.resolve('octane/universal/native')))
    .replaceAll("'test:list'", JSON.stringify(await primitiveModule('ios', 'list')))
    .replaceAll("'test:components'", JSON.stringify(await primitiveModule('ios', 'components')));
  return (await import('data:text/javascript,' + encodeURIComponent(code))).App;
}

describe.each([false, true])('recycleItems %s', (recycleItems) => {
  async function setup(ownHeight = true) {
    const App = await loadApp();
    const bn = createMockHost();
    const session = createSignalSession(bn);
    const { root, commands } = createTestRoot();
    const elementFn = (id: number) => ({ id });
    const log: string[] = [];
    const settle = async () => {
      await new Promise((resolve) => setImmediate(resolve));
      // The test root keeps the prop's name where a native root gives the event's.
      const batch = commands.splice(0).map((c) => (c.op === 'event' ? { ...c, type: c.type.slice(2) } : c));
      session.applyBatch({ commands: batch }, root, elementFn);
    };
    const show = async (data: string[]) => {
      root.render(App, { data, recycleItems, ownHeight, log });
      await settle();
    };
    await show(names);
    const list = bn.root().children[0].children[0];
    // The row that was pressed, where its slot is now, or the first slot of a list with its own height.
    const find = (node: any): any => {
      if (node.children[0]?.text === 'row 0') return node;
      for (const child of node.children) if (find(child)) return find(child);
    };
    const button = () => (ownHeight ? list.children[0].children[0] : find(list));
    const send = async (node: any, type: string, value = 0) => {
      session.dispatchFromNative(root, elementFn, null, bn.key(node), type, value, null);
      await settle();
    };
    const looksPressed = () => button().styles.get(STYLE_KEY.opacity)?.value === 0.5;
    await send(button(), 'pressin');
    assert.deepEqual(log.splice(0), ['in row 0', 'in page']);
    assert.equal(looksPressed(), true);
    return { root, show, settle, list, button, send, log, looksPressed };
  }

  test('the recycler puts another row there', async () => {
    const { root, list, button, send, log, looksPressed } = await setup();
    try {
      await send(list, 'bind', 7);
      assert.equal(button().children[0].text, 'row 7');
      assert.equal(looksPressed(), false, 'row 7 was never pressed');
      assert.deepEqual(log.splice(0), ['out row 0', 'out page'], 'once, with its own handler and item');
      await send(button(), 'pressout');
      assert.deepEqual(log, []);
    } finally {
      root.unmount();
    }
  });

  test('new data puts another row there', async () => {
    const { root, show, settle, button, send, log, looksPressed } = await setup();
    try {
      await show(['first', ...names]);
      await settle(); // what the end itself rendered
      assert.equal(button().children[0].text, 'first');
      assert.equal(looksPressed(), false, 'the new row was never pressed');
      assert.deepEqual(log.splice(0), ['out row 0', 'out page'], 'once, with its own handler and item');
      await send(button(), 'pressout');
      assert.deepEqual(log, []);
    } finally {
      root.unmount();
    }
  });

  // With `recycleItems` a slot keeps its place, so it gets another row here too.
  test('a new row above, in a list that scrolls with its page', async () => {
    const { root, show, settle, button, send, log, looksPressed } = await setup(false);
    try {
      const pressed = button();
      await show(['first', ...names]);
      await settle();
      if (recycleItems) {
        assert.deepEqual(log.splice(0), ['out row 0', 'out page']);
        return;
      }
      assert.equal(button(), pressed, 'the row keeps its views');
      assert.equal(looksPressed(), true, 'and its press');
      assert.deepEqual(log, []);
      await send(button(), 'pressout');
      assert.deepEqual(log, ['out row 0', 'out page']);
      assert.equal(looksPressed(), false);
    } finally {
      root.unmount();
    }
  });

  test('new data that keeps the row there keeps its press', async () => {
    const { root, show, button, send, log, looksPressed } = await setup();
    try {
      await show([...names, 'last']);
      assert.equal(looksPressed(), true);
      await send(button(), 'pressout');
      assert.deepEqual(log, ['out row 0', 'out page']);
      assert.equal(looksPressed(), false);
    } finally {
      root.unmount();
    }
  });
});
