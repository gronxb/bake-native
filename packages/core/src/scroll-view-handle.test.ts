import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { scrollViewHandle } from './scroll-view-handle.js';

const scroller = (more: object = {}) => ({ scrollTo: vi.fn(), scrollWidth: 900, scrollHeight: 700, ...more });

test('scrollTo takes x and y, and is animated unless the app says no', () => {
  const node = scroller();
  const handle = scrollViewHandle({ current: node }, false);
  handle.scrollTo();
  handle.scrollTo({ x: 5, y: 40, animated: false });
  handle.scrollTo({ y: 40, animated: true });
  assert.deepEqual(
    node.scrollTo.mock.calls.map(([options]) => options),
    [
      { left: 0, top: 0, behavior: 'smooth' },
      { left: 5, top: 40, behavior: 'auto' },
      { left: 0, top: 40, behavior: 'smooth' },
    ],
  );
});

test.each([
  ['the lower end', false, {}, { left: 0, top: 700 }],
  ['the right end of a horizontal one', true, {}, { left: 900, top: 0 }],
  ['the left end when the text goes from right to left', true, { direction: 'rtl' }, { left: -900, top: 0 }],
])('scrollToEnd goes to %s', (_, horizontal, style, place) => {
  vi.stubGlobal('getComputedStyle', () => ({ direction: 'ltr', flexDirection: 'row', ...style }));
  try {
    const node = scroller();
    scrollViewHandle({ current: node }, horizontal).scrollToEnd({ animated: false });
    assert.deepEqual(node.scrollTo.mock.calls, [[{ ...place, behavior: 'auto' }]]);
  } finally {
    vi.unstubAllGlobals();
  }
});

test('a scroller that gives no size goes far enough', () => {
  const node = scroller({ scrollWidth: undefined, scrollHeight: undefined });
  scrollViewHandle({ current: node }, false).scrollToEnd();
  scrollViewHandle({ current: node }, true).scrollToEnd();
  assert.deepEqual(
    node.scrollTo.mock.calls.map(([{ left, top }]) => [left, top]),
    [
      [0, 1e6],
      [1e6, 0],
    ],
  );
});

test('it reads the element at each call, and does nothing without one', () => {
  const element: { current: object | null } = { current: null };
  const handle = scrollViewHandle(element, false);
  handle.scrollTo({ y: 1 });
  handle.scrollToEnd();
  assert.equal(handle.getScrollableNode(), null);
  const node = scroller();
  element.current = node;
  handle.scrollTo({ y: 1 });
  assert.equal(node.scrollTo.mock.calls.length, 1);
  assert.equal(handle.getScrollableNode(), node);
});
