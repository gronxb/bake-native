// A List slot that gets another row while the press of its old row shows.
import assert from 'node:assert/strict';
import { createElement as h } from 'react';
import { describe, test } from 'vitest';
import { createMockHost, STYLE_KEY } from '@bake-native/core/host';
import { nativeHost } from '../test/native-host.ts';
import { List, Pressable, Text } from './index.js';

const names = Array.from({ length: 100 }, (_, index) => 'row ' + index);

describe.each([false, true])('recycleItems %s', (recycleItems) => {
  function setup(ownHeight = true) {
    const bn = createMockHost();
    const renderer = nativeHost(bn);
    const log: string[] = [];
    const show = (data: string[]) =>
      renderer.render(
        h(
          Pressable,
          { onPressIn: () => log.push('in page'), onPressOut: () => log.push('out page') } as any,
          h(List, {
            data,
            itemHeight: 40,
            initialCount: 3,
            recycleItems,
            style: ownHeight ? { height: 120 } : undefined,
            keyExtractor: (name: string) => name,
            renderItem: ({ item }: any) =>
              h(
                Pressable,
                {
                  onPressIn: () => log.push('in ' + item),
                  onPressOut: () => log.push('out ' + item),
                  style: ({ pressed }: any) => ({ opacity: pressed ? 0.5 : 1 }),
                } as any,
                h(Text, null, item),
              ),
          } as any),
        ),
      );
    show(names);
    const list = bn.root().children[0].children[0];
    // The row that was pressed, where its slot is now, or the first slot of a list with its own height.
    const find = (node: any): any => {
      if (node.children[0]?.text === 'row 0') return node;
      for (const child of node.children) if (find(child)) return find(child);
    };
    const button = () => (ownHeight ? list.children[0].children[0] : find(list));
    const send = (node: any, type: string, value = 0) => renderer.dispatch(bn.key(node), type, value);
    const looksPressed = () => button().styles.get(STYLE_KEY.opacity)?.value === 0.5;
    send(button(), 'pressin');
    assert.deepEqual(log.splice(0), ['in row 0', 'in page']);
    assert.equal(looksPressed(), true);
    return { show, list, button, send, log, looksPressed };
  }

  test('the recycler puts another row there', () => {
    const { list, button, send, log, looksPressed } = setup();
    send(list, 'bind', 7);
    assert.equal(button().children[0].text, 'row 7');
    assert.equal(looksPressed(), false, 'row 7 was never pressed');
    assert.deepEqual(log.splice(0), ['out row 0', 'out page'], 'once, with its own handler and item');
    send(button(), 'pressout');
    assert.deepEqual(log, []);
  });

  test('new data puts another row there', async () => {
    const { show, button, send, log, looksPressed } = setup();
    show(['first', ...names]);
    await Promise.resolve();
    assert.equal(button().children[0].text, 'first');
    assert.equal(looksPressed(), false, 'the new row was never pressed');
    assert.deepEqual(log.splice(0), ['out row 0', 'out page'], 'once, with its own handler and item');
    send(button(), 'pressout');
    assert.deepEqual(log, []);
  });

  // With `recycleItems` a slot keeps its place, so it gets another row here too.
  test('a new row above, in a list that scrolls with its page', async () => {
    const { show, button, send, log, looksPressed } = setup(false);
    const pressed = button();
    show(['first', ...names]);
    await Promise.resolve();
    if (recycleItems) {
      assert.deepEqual(log.splice(0), ['out row 0', 'out page']);
      return;
    }
    assert.equal(button(), pressed, 'the row keeps its views');
    assert.equal(looksPressed(), true, 'and its press');
    assert.deepEqual(log, []);
    send(button(), 'pressout');
    assert.deepEqual(log, ['out row 0', 'out page']);
    assert.equal(looksPressed(), false);
  });

  test('new data that keeps the row there keeps its press', () => {
    const { show, button, send, log, looksPressed } = setup();
    show([...names, 'last']);
    assert.equal(looksPressed(), true);
    send(button(), 'pressout');
    assert.deepEqual(log, ['out row 0', 'out page']);
    assert.equal(looksPressed(), false);
  });
});
