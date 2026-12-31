import assert from 'node:assert/strict';
import { test } from 'vitest';
import { FULL_WINDOW_CELLS, isFullWindow, sameBars, windowFault } from './full-window.ts';
import { ALL, actionCells } from './variants.ts';

test('only the four named cells hide the system bars', () => {
  const cells = ALL.flatMap((v) => [v, ...actionCells(v).map(({ suffix }) => `${v}-${suffix}`)]);
  assert.deepEqual(cells.filter((c) => isFullWindow(`${c}-light-text`)).sort(), [...FULL_WINDOW_CELLS].sort());
  assert.equal(isFullWindow('codex-relay-pair-dark-phone-native'), true);
  assert.equal(isFullWindow('rn-parity-suite-light-text'), false);
  assert.equal(isFullWindow('codex-relay-pair-scrolled-light-text'), false);
});

test('a root that is not the whole window is not judged', () => {
  const window = [402, 874];
  assert.equal(windowFault({ viewport: [402, 874], window }), null);
  assert.equal(windowFault({ viewport: [402, 874], window, viewportInWindow: [0, 0, 402, 874] }), null);
  assert.match(windowFault({ viewport: [402, 758], window })!, /the root is 402×758, the window 402×874/);
  assert.match(windowFault({ viewport: [402, 874], window, viewportInWindow: [0, 24, 402, 874] })!, /at 0, 24/);
  assert.match(windowFault({ viewport: [402, 874] })!, /does not say/);
  assert.match(windowFault({ viewport: [411.429, 914], window: [411.429, 914] })!, /whole CSS px/);
});

test('the bars are compared at their edges only, and at each of them', () => {
  const [width, height] = [6, 8];
  const picture = (...changed: Array<[number, number]>) => {
    const data = new Uint8Array(width * height * 4);
    for (const [x, y] of changed) data[(y * width + x) * 4 + 1] = 1;
    return { width, height, data };
  };
  const bars = [1, 2, 1, 3];
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const inBar = x < 1 || x >= 5 || y < 2 || y >= 5;
      assert.equal(sameBars(picture(), picture([x, y]), bars), !inBar, `${x}, ${y}`);
    }
  assert.equal(sameBars(picture(), picture([0, 0]), [0, 0, 0, 0]), true);
  assert.equal(sameBars(picture(), { ...picture(), width: 8, height: 6 }, bars), false);
});
