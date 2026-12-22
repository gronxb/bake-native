import assert from 'node:assert/strict';
import { test } from 'vitest';
import { flushNodeLayoutListeners } from './layout-events.js';

test('flushNodeLayoutListeners reads rootWindowOrigin 0 times when unchanged, <=1 time for N changed boxes, ignores root-origin moves when layout is unchanged, and skips shifting Modal nodes', () => {
  let origin = { x: 24, y: 186 };
  let originReads = 0;
  let rectReads = 0;

  const boxes = new Map<object, { x: number; y: number; width: number; height: number }>();
  const modalHandles = new WeakSet<object>();

  const bn = {
    localRect(h: object) {
      return boxes.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };
    },
    rect(h: object) {
      rectReads += 1;
      const b = boxes.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };
      return modalHandles.has(h) ? b : { ...b, x: b.x + origin.x, y: b.y + origin.y };
    },
    layoutFrame(h: object) {
      return boxes.get(h) ?? { x: 0, y: 0, width: 0, height: 0 };
    },
    rootWindowOrigin() {
      originReads += 1;
      return origin;
    },
    isInModal(h: object) {
      return modalHandles.has(h);
    },
  };

  const delivered: Array<{ lid: number; ev: any }> = [];
  const root = {
    dispatchEvent(lid: number, ev: any) {
      delivered.push({ lid, ev });
    },
  };

  const makeRec = (id: number, type: 'layout' | 'parentlayout', modal = false) => {
    const handle = { id };
    if (modal) modalHandles.add(handle);
    return {
      id,
      handle,
      destroyed: false,
      listeners: new Map([[type, new Set([id])]]),
      lastLayout: null,
      lastParentLayout: null,
    };
  };

  // 4 page `layout` nodes, 1 modal `layout` node, 1 `parentlayout` node.
  const pageRecs = [1, 2, 3, 4].map((id) => makeRec(id, 'layout', false));
  const modalRec = makeRec(5, 'layout', true);
  const parentRec = makeRec(6, 'parentlayout', false);
  for (let i = 0; i < pageRecs.length; i++) {
    boxes.set(pageRecs[i].handle, { x: 10 + i * 20, y: 20 + i * 10, width: 100, height: 40 });
  }
  boxes.set(modalRec.handle, { x: 40, y: 206, width: 120, height: 44 });
  boxes.set(parentRec.handle, { x: 8, y: 12, width: 80, height: 30 });

  const layoutListeners = new Set([...pageRecs, modalRec, parentRec]);
  const flush = () =>
    flushNodeLayoutListeners({
      bn,
      layoutListeners,
      root,
      boundElementFn: (id: number) => ({ id }),
      isDisposed: () => false,
    });

  // 1) Initial flush: 5 `layout` boxes changed (4 page + 1 modal) -> AT MOST 1 rootWindowOrigin read,
  //    0 bn.rect calls; page nodes shifted by (24, 186), modal node NOT shifted, parentlayout unshifted.
  flush();
  assert.equal(originReads, 1, '5 changed boxes must read rootWindowOrigin at most once');
  assert.equal(rectReads, 0, 'flush must use localRect instead of per-node bn.rect');
  assert.equal(delivered.length, 6);
  assert.deepEqual(delivered.find((d) => d.lid === 1)?.ev.nativeEvent.layout, {
    x: 34,
    y: 206,
    width: 100,
    height: 40,
  });
  assert.deepEqual(delivered.find((d) => d.lid === 5)?.ev.nativeEvent.layout, {
    x: 40,
    y: 206,
    width: 120,
    height: 44,
  });
  assert.equal(delivered.find((d) => d.lid === 6)?.ev.x, 8);

  // 2) Repeat flush with no box changes -> 0 rootWindowOrigin reads, 0 events fired.
  delivered.length = 0;
  originReads = 0;
  flush();
  assert.equal(originReads, 0, 'unchanged flush must make 0 rootWindowOrigin reads');
  assert.equal(delivered.length, 0, 'unchanged flush must fire 0 events');

  // 3) Root moves in OS window (e.g. collapsing toolbar: y 186 -> 130) with layout unchanged ->
  //    0 rootWindowOrigin reads and 0 spurious onLayout events!
  origin = { x: 24, y: 130 };
  flush();
  assert.equal(originReads, 0, 'moving root without layout changes must make 0 rootWindowOrigin reads');
  assert.equal(delivered.length, 0, 'moving root without layout changes must fire 0 spurious onLayout events');

  // 4) Only the Modal node changes -> 0 rootWindowOrigin reads, modal delivered unshifted.
  boxes.set(modalRec.handle, { x: 40, y: 220, width: 120, height: 44 });
  flush();
  assert.equal(originReads, 0, 'modal-only layout change must make 0 rootWindowOrigin reads');
  assert.equal(delivered.length, 1);
  assert.deepEqual(delivered[0].ev.nativeEvent.layout, { x: 40, y: 220, width: 120, height: 44 });

  // 5) Only a `parentlayout` node changes -> 0 rootWindowOrigin reads.
  delivered.length = 0;
  boxes.set(parentRec.handle, { x: 8, y: 12, width: 96, height: 30 });
  flush();
  assert.equal(originReads, 0, 'parentlayout-only change must make 0 rootWindowOrigin reads');
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].ev.width, 96);
});
