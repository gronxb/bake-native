import assert from 'node:assert/strict';
import { test, vi } from 'vitest';

vi.stubGlobal('__BAKE_TARGET__', 'ios');
const { octaneStyle, StyleSheet } = await import('./style.js');
const { encoderOrder, inSourceOrder } = await import('@bake-native/core/host');

test('an axis or edge next to a shorthand takes its own side of the text', () => {
  assert.deepEqual(octaneStyle({ padding: '8px 16px', paddingVertical: 4 }), {
    padding: '8px 16px',
    paddingTop: 4,
    paddingBottom: 4,
  });
  // A component of the package splits it, because its own sides come before those of the app.
  const own = { marginTop: 0, marginRight: 0, marginBottom: 0, marginLeft: 0 };
  assert.deepEqual(inSourceOrder(octaneStyle({ margin: '1px calc(2px + 1rem) 3px', marginTop: 9 }, own)), {
    marginTop: 9,
    marginRight: 'calc(2px + 1rem)',
    marginBottom: '3px',
    marginLeft: 'calc(2px + 1rem)',
  });
  // Brackets as deep as this stay one value, in front of the longhand.
  const deep = { margin: '1px calc(2px + (1rem * (1 + 1)))\n3px', marginTop: 5 };
  assert.deepEqual(Object.entries(inSourceOrder(deep)), Object.entries(deep));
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

test('a text flex stays one value, and a text next to a side follows the order as in React', () => {
  assert.deepEqual(Object.entries(octaneStyle({ flex: '2 1 0%', flexShrink: 3 })), [
    ['flex', '2 1 0%'],
    ['flexShrink', 3],
  ]);
  assert.deepEqual(Object.entries(octaneStyle([{ flexShrink: 3 }, { flex: '2 1 0%' }])), [
    ['flexShrink', 3],
    ['flex', '2 1 0%'],
  ]);
  // One plain number is the exception: the encoder has a slot for it.
  assert.deepEqual(octaneStyle({ flex: '2' }), { flexGrow: 2, flexShrink: 1, flexBasis: '0%' });
  assert.deepEqual(octaneStyle({ flex: 'var(--flex)' }), { flex: 'var(--flex)' });
  const after = octaneStyle({ padding: 'var(--pad)', paddingVertical: 4 });
  assert.deepEqual(Object.entries(after), [
    ['padding', 'var(--pad)'],
    ['paddingTop', 4],
    ['paddingBottom', 4],
  ]);
  assert.deepEqual(Object.keys(encoderOrder({ paddingTop: 4, padding: 'var(--pad)' })), ['paddingTop', 'padding']);
});

test('of a margin or padding and one of its sides, the later one wins', () => {
  const sides = { paddingTop: 4, paddingRight: 10, paddingBottom: 10, paddingLeft: 10 };
  const all = { paddingTop: 10, paddingRight: 10, paddingBottom: 10, paddingLeft: 10 };
  assert.deepEqual(inSourceOrder(octaneStyle({ padding: 10, paddingTop: 4 })), sides);
  assert.deepEqual(inSourceOrder(octaneStyle({ paddingTop: 4, padding: 10 })), all);
  assert.deepEqual(inSourceOrder(octaneStyle({ margin: '1px 2px', marginLeft: 0 })), {
    marginTop: '1px',
    marginRight: '2px',
    marginBottom: '1px',
    marginLeft: 0,
  });
  // Alone it stays as it is written.
  const alone = { padding: '1px 2px', margin: 'auto' };
  assert.equal(octaneStyle(alone), alone);
  // The sides of the margin say nothing about the padding.
  assert.deepEqual(octaneStyle({ padding: 'var(--pad)', marginHorizontal: 2 }), {
    padding: 'var(--pad)',
    marginRight: 2,
    marginLeft: 2,
  });
  const defaults = { paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 };
  assert.deepEqual(Object.entries(octaneStyle({ padding: 'var(--pad)' }, defaults)), [
    ...Object.entries(defaults),
    ['padding', 'var(--pad)'],
  ]);
});
