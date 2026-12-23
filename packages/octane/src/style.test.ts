import assert from 'node:assert/strict';
import { test, vi } from 'vitest';

vi.stubGlobal('__BAKE_TARGET__', 'ios');
const { octaneStyle, StyleSheet } = await import('./style.js');

test('an axis or edge next to a shorthand takes its own side of the text', () => {
  assert.deepEqual(octaneStyle({ padding: '8px 16px', paddingVertical: 4 }), {
    paddingTop: 4,
    paddingRight: '16px',
    paddingBottom: 4,
    paddingLeft: '16px',
  });
  assert.deepEqual(octaneStyle({ margin: '1px calc(2px + 1rem) 3px', marginHorizontal: undefined, marginTop: 9 }), {
    margin: '1px calc(2px + 1rem) 3px',
    marginTop: 9,
  });
  assert.deepEqual(octaneStyle({ margin: '1px calc(2px + 1rem)\n3px', marginVertical: 5 }), {
    marginTop: 5,
    marginRight: 'calc(2px + 1rem)',
    marginBottom: 5,
    marginLeft: 'calc(2px + 1rem)',
  });
});

test('a checked bundle hands a negative size or factor to the encoder as it is written', () => {
  assert.deepEqual(octaneStyle({ flex: -2, fontSize: -16, lineHeight: -8 }), {
    flex: -2,
    fontSize: -16,
    lineHeight: -8,
  });
  assert.deepEqual(octaneStyle({ flex: -1, fontSize: 16 }), {
    flexGrow: 0,
    flexShrink: 1,
    flexBasis: 'auto',
    fontSize: '1rem',
  });
});

test('StyleSheet.create takes the values of a stylesheet', () => {
  const card = { height: '100vh', gap: '1rem', color: 'oklch(0.55 0.2 250)' };
  assert.deepEqual(StyleSheet.create({ card }).card, card);
});
