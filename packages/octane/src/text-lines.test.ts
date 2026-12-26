import assert from 'node:assert/strict';
import { test } from 'vitest';
import { STYLE_KEY, encodeExtraInlineCss, encodePropsStyles } from '../../core/src/signal/style-keys.js';
import { createTestRoot } from '../test/host-commands.js';
import { loadPrimitives } from '../test/native-templates.ts';

type Command = { id: number; op: string; type: string; props?: Record<string, unknown> };

async function hostText(target: 'web' | 'ios', props: Record<string, unknown>) {
  const { Text } = await loadPrimitives(target, 'view');
  const { root, commands } = createTestRoot();
  try {
    root.render(Text, { children: 'extraordinary', ...props });
    const created = (commands as Command[]).find((c) => c.op === 'create' && ['span', 'bake-text'].includes(c.type));
    assert.ok(created?.props, `${target}: the Text has a host element`);
    return created.props;
  } finally {
    root.unmount();
  }
}

// One word that is wider than the box has no further line to hide, so only `text-overflow` gives it a "…".
for (const target of ['web', 'ios'] as const) {
  test(`${target}: numberOfLines ends a word that is too wide in an ellipsis, unless the app chose its own end`, async () => {
    for (const numberOfLines of [1, 2]) {
      const style = (await hostText(target, { numberOfLines, style: { color: 'red' } })).style as any;
      assert.equal(style.textOverflow, 'ellipsis');
      assert.equal(style.overflow, 'hidden');
      assert.equal(style.color, 'red');
      const own = await hostText(target, { numberOfLines, style: { textOverflow: 'clip' } });
      assert.equal((own.style as any).textOverflow, 'clip');
    }
    assert.equal((await hostText(target, {})).style, undefined);
  });
}

test('the web gets the CSS line clamp, a native host numberOfLines and no display that shows a hidden text', async () => {
  const style = (await hostText('web', { numberOfLines: 2 })).style as any;
  assert.deepEqual([style.display, style.WebkitLineClamp, style.WebkitBoxOrient], ['-webkit-box', 2, 'vertical']);
  const native = await hostText('ios', { numberOfLines: 2 });
  assert.equal(native.numberOfLines, 2);
  assert.deepEqual(native.style, { textOverflow: 'ellipsis', overflow: 'hidden' });
});

// Every such row of a list pays for this, so it goes to the host as numbers and not as CSS text to parse.
test('a native host gets the end of the line as a number', async () => {
  for (const numberOfLines of [1, 2]) {
    for (const [style, value] of [
      [undefined, 1],
      [{ textOverflow: 'clip' }, 0],
    ] as const) {
      const host = (await hostText('ios', { numberOfLines, style })).style as any;
      assert.equal(encodeExtraInlineCss(host), '');
      assert.equal(encodePropsStyles({ style: host })?.get(STYLE_KEY.textOverflow)?.value, value);
    }
  }
});

for (const target of ['web', 'ios'] as const) {
  test(`${target}: numberOfLines keeps the app's display: none`, async () => {
    const style = (await hostText(target, { numberOfLines: 2, style: { display: 'none' } })).style as any;
    assert.equal(style.display, 'none');
  });
}
