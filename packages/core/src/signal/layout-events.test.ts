import assert from 'node:assert/strict';
import { test } from 'vitest';
import { flushNodeLayoutListeners, readParentLayoutBox, sameLayoutBox } from './layout-events.js';

test('readParentLayoutBox prefers untransformed layoutFrame and falls back to rect delta', () => {
  const rec = { handle: 'child', parent: { handle: 'parent' } };
  const painted = { x: 53, y: 41, width: 180, height: 72 };
  const withFrame = readParentLayoutBox(
    { rect: () => painted, layoutFrame: () => ({ x: 10, y: 8, width: 60, height: 24 }) },
    rec,
    painted,
  );
  assert.deepEqual(withFrame, { x: 10, y: 8, width: 60, height: 24 });

  const fallback = readParentLayoutBox(
    { rect: (h: string) => (h === 'parent' ? { x: 20, y: 15, width: 300, height: 200 } : painted) },
    rec,
    painted,
  );
  assert.deepEqual(fallback, { x: 33, y: 26, width: 180, height: 72 });
  assert.equal(sameLayoutBox(withFrame, { x: 10, y: 8, width: 60, height: 24 }), true);
  assert.equal(sameLayoutBox(withFrame, fallback), false);
});

test('flushNodeLayoutListeners deduplicates layout and parentlayout independently', () => {
  let painted = { x: 53, y: 41, width: 180, height: 72 };
  let frame = { x: 10, y: 8, width: 60, height: 24 };
  const bn = { rect: () => painted, layoutFrame: () => frame };
  const rec: any = {
    id: 7,
    handle: 'box',
    destroyed: false,
    parent: null,
    lastLayout: null,
    lastParentLayout: null,
    listeners: new Map([
      ['layout', new Set([1])],
      ['parentlayout', new Set([2])],
    ]),
  };
  const layoutOut: any[] = [];
  const parentOut: any[] = [];
  const root = {
    dispatchEvent(lid: number, ev: any) {
      if (lid === 1) layoutOut.push(ev.nativeEvent.layout);
      if (lid === 2) parentOut.push({ target: ev.target, x: ev.x, y: ev.y, width: ev.width, height: ev.height });
    },
  };
  const run = () =>
    flushNodeLayoutListeners({
      bn,
      layoutListeners: new Set([rec]),
      root,
      boundElementFn: (id: number) => ({ id }),
      isDisposed: () => false,
    });

  run();
  assert.deepEqual(layoutOut, [{ x: 53, y: 41, width: 180, height: 72 }]);
  assert.deepEqual(parentOut, [{ target: { id: 7 }, x: 10, y: 8, width: 60, height: 24 }]);

  painted = { x: 64, y: 41, width: 180, height: 72 };
  run();
  assert.equal(layoutOut.length, 2);
  assert.equal(parentOut.length, 1);

  frame = { x: 12, y: 8, width: 60, height: 24 };
  run();
  assert.equal(layoutOut.length, 2);
  assert.equal(parentOut.length, 2);
});
