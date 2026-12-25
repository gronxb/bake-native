import assert from 'node:assert/strict';
import { test } from 'vitest';
import { FULL_WINDOW_CELLS, isFullWindow, windowFault } from './full-window.ts';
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
