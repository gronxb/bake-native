import assert from 'node:assert/strict';
import { test } from 'vitest';
import { isMobile } from './platform.ts';
import { PAGE_SWIPE_MS, pageSwipe, scrollPageUntilVisible } from './scroll.ts';

function fakes(visibleAfter: number) {
  const calls: unknown[] = [];
  let swipes = 0;
  const screen = {
    swipe: async (options: unknown) => {
      calls.push(['swipe', options]);
      swipes++;
    },
    scrollUntilVisible: async (_target: unknown, options: unknown) => {
      calls.push(['scrollUntilVisible', options]);
    },
  };
  let coast = 2;
  const target = {
    isVisible: async () => swipes >= visibleAfter,
    // The page goes on for two more looks after the finger left it.
    boundingBox: async () => {
      if (coast > 0) coast--;
      return { x: 0, y: coast * 40, width: 100, height: 40 };
    },
    toString: () => 'getByText("Invite people")',
  };
  return { calls, screen, target, coasts: () => coast > 0 };
}

test('a step scrolls the content the named way: the finger moves the other way, down the middle', () => {
  assert.deepEqual(pageSwipe('down'), { from: { x: '50%', y: '70%' }, to: { x: '50%', y: '30%' } });
  assert.deepEqual(pageSwipe('up'), { from: { x: '50%', y: '30%' }, to: { x: '50%', y: '70%' } });
  assert.deepEqual(pageSwipe('right'), { from: { x: '70%', y: '50%' }, to: { x: '30%', y: '50%' } });
  assert.deepEqual(pageSwipe('left'), { from: { x: '30%', y: '50%' }, to: { x: '70%', y: '50%' } });
});

test('on a phone the page is swiped at explicit points until the target shows', async () => {
  for (const platform of ['ios', 'android']) {
    const { calls, screen, target } = fakes(2);
    await scrollPageUntilVisible(screen, isMobile(platform), target as any, { direction: 'up' });
    const swipe = ['swipe', { ...pageSwipe('up'), duration: PAGE_SWIPE_MS }];
    assert.deepEqual(calls, [swipe, swipe], platform);
  }
});

test('after a swipe it returns only once the target stands still', async () => {
  const { screen, target, coasts } = fakes(1);
  await scrollPageUntilVisible(screen, true, target as any);
  assert.equal(coasts(), false);
});

test('a target already on screen takes no swipe', async () => {
  const { calls, screen, target } = fakes(0);
  await scrollPageUntilVisible(screen, true, target as any);
  assert.deepEqual(calls, []);
});

test('the scroll gives up at its deadline and names the target', async () => {
  const { screen, target } = fakes(Infinity);
  let clock = 0;
  const now = () => (clock += 1000);
  await assert.rejects(
    scrollPageUntilVisible(screen, true, target as any, { timeout: 3000 }, now),
    /getByText\("Invite people"\) did not become visible after 2 page swipes down \(3000 ms\)/,
  );
});

test('the web and the desktop hosts keep the runner scroll of their viewport', async () => {
  for (const platform of ['web', 'macos', 'windows']) {
    const { calls, screen, target } = fakes(Infinity);
    await scrollPageUntilVisible(screen, isMobile(platform), target as any, { direction: 'down', timeout: 60000 });
    assert.deepEqual(calls, [['scrollUntilVisible', { direction: 'down', timeout: 60000 }]], platform);
  }
});
