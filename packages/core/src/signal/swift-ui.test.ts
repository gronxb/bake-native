import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import { STYLE_KEY } from './style-keys.js';

/** The border CSS uses for the recorded styles: no style is `none`, whose used width is 0. */
function usedBorder(styles: Map<number, { value: number }>) {
  const solid = styles.get(STYLE_KEY.borderStyle)?.value === 0;
  return solid ? (styles.get(STYLE_KEY.borderWidth)?.value ?? 3) : 0;
}

test('only the outlined SwiftUI button has a border where the host draws it from styles', () => {
  const bn = createMockHost({ platform: 'android' });
  const session = createSignalSession(bn);
  const button = (op: string, variant: string) =>
    session.applyBatch(
      {
        commands: [
          {
            op,
            id: 1,
            type: 'swiftui-button',
            props: { label: 'Go', modifiers: [{ $type: 'buttonStyle', style: variant }] },
          },
          ...(op === 'create' ? [{ op: 'insert', id: 1, parent: null }] : []),
        ],
      },
      { dispatchEvent() {} },
      (id: number) => ({ id }),
    );
  button('create', 'bordered');
  const { styles } = bn._root.children[0];
  assert.equal(usedBorder(styles), 1);
  for (const [variant, width] of [
    ['plain', 0],
    ['outlined', 1],
    ['borderedProminent', 0],
  ] as const) {
    button('update', variant);
    assert.equal(usedBorder(styles), width, variant);
  }
  session.dispose();
});
