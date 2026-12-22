import assert from 'node:assert/strict';
import { test } from 'vitest';
import { collectChangedLayouts } from './layout-hydration.js';

test('collectChangedLayouts reads rootWindowOrigin 0 times when unchanged, <=1 time for N changed boxes, ignores root-origin moves, and skips shifting Modal nodes', () => {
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

  const state = {
    layoutEntries: new Set<object>(),
    metaByHandle: new Map<object, any>(),
    parentOf: new Map<object, object>(),
  };

  const pageHandles = [1, 2, 3, 4].map((id) => ({ id }));
  const modalHandle = { id: 5 };
  modalHandles.add(modalHandle);

  for (let i = 0; i < pageHandles.length; i++) {
    const h = pageHandles[i];
    boxes.set(h, { x: 10 + i * 20, y: 20 + i * 10, width: 100, height: 40 });
    state.layoutEntries.add(h);
    state.metaByHandle.set(h, { onLayout: () => {} });
  }
  boxes.set(modalHandle, { x: 40, y: 206, width: 120, height: 44 });
  state.layoutEntries.add(modalHandle);
  state.metaByHandle.set(modalHandle, { onLayout: () => {} });

  // 1) Initial flush: 5 boxes changed -> 1 rootWindowOrigin read, 0 bn.rect reads.
  const first = collectChangedLayouts(state, bn);
  assert.equal(originReads, 1);
  assert.equal(rectReads, 0);
  assert.equal(first.length, 5);
  assert.deepEqual(first[0].ev.nativeEvent.layout, { x: 34, y: 206, width: 100, height: 40 });
  assert.deepEqual(first[4].ev.nativeEvent.layout, { x: 40, y: 206, width: 120, height: 44 });

  // 2) Repeat flush unchanged -> 0 reads, 0 events.
  originReads = 0;
  assert.equal(collectChangedLayouts(state, bn).length, 0);
  assert.equal(originReads, 0);

  // 3) Root moved without layout change -> 0 reads, 0 spurious events.
  origin = { x: 24, y: 130 };
  assert.equal(collectChangedLayouts(state, bn).length, 0);
  assert.equal(originReads, 0);

  // 4) Modal-only change -> 0 reads, modal not shifted.
  boxes.set(modalHandle, { x: 40, y: 220, width: 120, height: 44 });
  const modalOnly = collectChangedLayouts(state, bn);
  assert.equal(originReads, 0);
  assert.equal(modalOnly.length, 1);
  assert.deepEqual(modalOnly[0].ev.nativeEvent.layout, { x: 40, y: 220, width: 120, height: 44 });
});
