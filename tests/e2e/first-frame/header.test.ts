import assert from 'node:assert/strict';
import { test } from 'vitest';
import { headerBottom } from './header.ts';

type Box = { y: number; height: number };

/** A screen with these headers. As in the real one, only `boundingBox()` waits for a missing element. */
function screenWith(headers: Record<string, Box>) {
  const waited: string[] = [];
  const getByRole = (role: string) => ({
    count: async () => (role in headers ? 1 : 0),
    first: () => ({
      boundingBox: async () => {
        if (role in headers) return headers[role];
        waited.push(role);
        throw new Error('timeout');
      },
    }),
  });
  return { screen: { getByRole }, waited };
}

test('a list without a header has no bottom edge, and nothing waits for one', async () => {
  const { screen, waited } = screenWith({});
  assert.equal(await headerBottom(screen), 0);
  assert.deepEqual(waited, []);
});

test('the header ends below its box: the navigation bar, or else the toolbar', async () => {
  const bar = screenWith({ navigation: { y: 54, height: 44 }, toolbar: { y: 0, height: 10 } });
  assert.equal(await headerBottom(bar.screen), 98);
  const toolbar = screenWith({ toolbar: { y: 24, height: 56 } });
  assert.equal(await headerBottom(toolbar.screen), 80);
  assert.deepEqual([...bar.waited, ...toolbar.waited], []);
});
