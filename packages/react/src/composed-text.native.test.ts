import assert from 'node:assert/strict';
import { createElement as h, useState } from 'react';
import { createMockHost } from '@bake-native/core/host';
import { test } from 'vitest';
import { composeWord } from '../../core/test/compose-word.ts';
import { nativeHost } from '../test/native-host.ts';

// A key waits until JavaScript has committed the new value (#771). So a slow render cannot send the field a value
// that is older than its text, which would end the syllable the user is typing.
test('a slow render of a plain useState field keeps a Korean word whole', () => {
  const bn = createMockHost();
  const host = nativeHost(bn);
  const rendered: string[] = [];
  function Field() {
    const [value, setValue] = useState('');
    rendered.push(value);
    for (const end = performance.now() + 20; performance.now() < end; );
    return h('bake-textinput', { value, onChange: (e: any) => setValue(e.target.value) });
  }
  host.render(h(Field));
  const input = bn.root().children[0];
  const word = composeWord(bn, input, (type, extra) => host.dispatch(bn.key(input), type, 0, extra));
  assert.deepEqual(word.older, [], 'a value the field had already left behind');
  assert.equal(word.text, '한글');
  assert.deepEqual(rendered, ['', 'ㅎ', '하', '한', '한ㄱ', '한그', '한글']);
});
