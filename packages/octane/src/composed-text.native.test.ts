import assert from 'node:assert/strict';
import { createMockHost, createSignalSession } from '@bake-native/core/host';
import { test } from 'vitest';
import { composeWord } from '../../core/test/compose-word.ts';
import { compileNative } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

// A key waits until JavaScript has committed the new value (#771). So a slow render cannot send the field a value
// that is older than its text, which would end the syllable the user is typing.
test('a slow render of a plain useState field keeps a Korean word whole', async () => {
  const source = `import { useState } from 'octane';
    export const rendered = [];
    function slow(value) {
      rendered.push(value);
      for (const end = performance.now() + 20; performance.now() < end; );
      return value;
    }
    export function Field() @{
      const [value, setValue] = useState('');
      <bake-textinput value={slow(value)} onInput={(e) => setValue(e.target.value)} />
    }`;
  const native = JSON.stringify(import.meta.resolve('octane/universal/native'));
  const code = compileNative(source, 'composed-text.tsrx').code.replace(/(["'])(?:bake:renderer|octane)\1/g, native);
  const { Field, rendered } = await import('data:text/javascript,' + encodeURIComponent(code));
  const bn = createMockHost();
  const signal = createSignalSession(bn);
  const elements = new Map();
  const element = (id) => elements.get(id) ?? elements.set(id, { id }).get(id);
  const root = octaneRenderer.createRoot(
    {
      id: 'native',
      signal,
      events: {
        classify: (name) =>
          /^on[A-Z]/.test(name) ? { type: name.slice(2).toLowerCase(), priority: 'discrete' } : null,
      },
      getPublicInstance: (_, id) => element(id),
      prepareBatch: (_, batch) => ({ apply: () => signal.applyBatch(batch, root, element), abort() {} }),
    },
    { scheduleMicrotask: queueMicrotask },
  );
  signal.setHostContext(root, element);
  try {
    root.render(Field, {});
    const input = bn.root().children[0];
    const word = composeWord(bn, input, (type, extra) =>
      signal.dispatchFromNative(root, element, null, bn.key(input), type, 0, extra),
    );
    assert.deepEqual(word.older, [], 'a value the field had already left behind');
    assert.equal(word.text, '한글');
    assert.deepEqual(rendered, ['', 'ㅎ', '하', '한', '한ㄱ', '한그', '한글']);
  } finally {
    root.unmount();
    signal.dispose();
  }
});
