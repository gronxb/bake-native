import assert from 'node:assert/strict';
import { createMockHost } from '@bake-native/core/host';
import { createElement as h } from 'react';
import { test } from 'vitest';
import { nativeHost } from '../test/native-host.ts';
import { Pressable, Text } from './index.js';

// A press goes up as a click does in the DOM. The host names the paragraph when a tap lands on a text inside it.
test('a pressable gets the tap on a text in it whose own onPress is gone', () => {
  const bn = createMockHost();
  const host = nativeHost(bn);
  const heard: string[] = [];
  const page = (press: boolean, inner: boolean) =>
    h(
      Pressable,
      { onPress: () => heard.push('outer') },
      h(
        Text,
        { onPress: press ? () => heard.push('text') : undefined },
        'one ',
        h(Text, { onPress: inner ? () => heard.push('inner') : undefined }, 'two'),
      ),
    );
  host.render(page(false, false));
  const text = bn.root().children[0].children[0];
  const tap = (node: any) => {
    host.dispatch(bn.key(node), 'press');
    return heard.splice(0);
  };
  assert.deepEqual([tap(text), tap(text.children[1])], [['outer'], ['outer']]);
  host.render(page(true, true));
  assert.deepEqual(
    [tap(text), tap(text.children[1])],
    [
      ['text', 'outer'],
      ['inner', 'text', 'outer'],
    ],
  );
  host.render(page(false, false));
  assert.deepEqual([tap(text), tap(text.children[1])], [['outer'], ['outer']]);
});
