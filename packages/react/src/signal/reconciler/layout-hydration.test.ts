import assert from 'node:assert/strict';
import { test } from 'vitest';
import { collectChangedLayouts, createLayoutAndCommitScheduler, linkHydrationChildren } from './layout-hydration.js';
import { createRendererState } from './state.js';

test('linkHydrationChildren populates kind, customType, firstChild, nextSibling, parentOf, and keys', () => {
  const state = createRendererState();
  let nextKey = 100;
  const bn = { key: () => nextKey++ };
  const root = { id: 'root' };
  const a = { id: 'a' };
  const a1 = { id: 'a1' };
  const b = { id: 'b' };

  const first = linkHydrationChildren(
    state,
    bn,
    [
      { h: a, kind: 1, customType: 0, children: [{ h: a1, kind: 2, customType: 9, children: [] }] },
      { h: b, kind: 3, children: [] },
    ],
    root,
  );

  assert.equal(first, a);
  assert.equal(state.parentOf.get(a), root);
  assert.equal(state.parentOf.get(b), root);
  assert.equal(state.parentOf.get(a1), a);

  const metaA = state.metaByHandle.get(a);
  const metaA1 = state.metaByHandle.get(a1);
  const metaB = state.metaByHandle.get(b);
  assert.equal(metaA.firstChild, a1);
  assert.equal(metaA.nextSibling, b);
  assert.equal(metaA1.customType, 9);
  assert.equal(metaA1.firstChild, null);
  assert.equal(metaB.nextSibling, null);
  assert.equal(state.handleByKey.get(metaA.key), a);
  assert.equal(linkHydrationChildren(state, bn, [], root), null);
});

test('collectChangedLayouts skips zero rects, deduplicates unchanged rects, and prunes stale entries', () => {
  const state = createRendererState();
  const h1 = { id: 1 };
  const h2 = { id: 2 };
  const stale = { id: 3 };
  const onLayout = () => {};

  state.getMeta(h1).onLayout = onLayout;
  state.getMeta(h2).onLayout = onLayout;
  state.layoutEntries.add(h1);
  state.layoutEntries.add(h2);
  state.layoutEntries.add(stale);

  const rects = new Map<any, any>([
    [h1, { x: 10, y: 20, width: 100, height: 40 }],
    [h2, { x: 0, y: 0, width: 0, height: 0 }],
  ]);
  const bn = { rect: (h: any) => rects.get(h) };

  const first = collectChangedLayouts(state, bn);
  assert.equal(first.length, 1);
  assert.deepEqual(first[0].ev, {
    x: 10,
    y: 20,
    width: 100,
    height: 40,
    rootTop: 0,
    nativeEvent: { layout: { x: 10, y: 20, width: 100, height: 40 } },
  });
  assert.equal(state.layoutEntries.has(stale), false);

  // Unchanged rect produces empty pending list
  assert.equal(collectChangedLayouts(state, bn).length, 0);

  // Changed rect emits again
  rects.set(h1, { x: 10, y: 20, width: 200, height: 40 });
  assert.equal(collectChangedLayouts(state, bn).length, 1);
});

test('createLayoutAndCommitScheduler coalesces microtask commits and restores priority on sync layout flush', async () => {
  const state = createRendererState();
  const handle = {};
  const seen: any[] = [];
  state.getMeta(handle).onLayout = (ev: any) => {
    seen.push(ev.width);
    if (ev.width === 50) throw new Error('listener failure should be swallowed');
  };
  state.layoutEntries.add(handle);

  let currentRect = { x: 0, y: 0, width: 50, height: 20 };
  let commitCount = 0;
  const bn = {
    rect: () => currentRect,
    commit: () => {
      commitCount++;
    },
  };

  let priority = 0;
  const observedPriorities: number[] = [];
  const scheduler = createLayoutAndCommitScheduler({
    state,
    getBn: () => bn,
    getPriority: () => priority,
    setPriority: (p: number) => {
      priority = p;
    },
    defaultEventPriority: 16,
    flushSyncWork: (fn: () => void) => {
      observedPriorities.push(priority);
      fn();
    },
  });

  // Multiple scheduleHydrationCommit calls in same tick coalesce into one commit + layout flush
  scheduler.scheduleHydrationCommit(bn);
  scheduler.scheduleHydrationCommit(bn);
  scheduler.scheduleHydrationCommit(bn);
  assert.equal(commitCount, 0);

  await new Promise<void>((r) => queueMicrotask(r));
  assert.equal(commitCount, 1);
  assert.deepEqual(seen, [50]);

  // Sync flush wraps execution with defaultEventPriority and restores previous priority
  currentRect = { x: 0, y: 0, width: 120, height: 20 };
  priority = 4;
  scheduler.flushLayoutListeners(true);
  assert.deepEqual(observedPriorities, [16]);
  assert.equal(priority, 4);
  assert.deepEqual(seen, [50, 120]);
});

test('collectChangedLayouts uses untransformed bn.layoutFrame for onParentLayout and deduplicates independently', () => {
  const state = createRendererState();
  const handle = {};
  const layoutCalls: any[] = [];
  const parentCalls: any[] = [];
  const meta = state.getMeta(handle);
  meta.onLayout = (ev: any) => layoutCalls.push(ev.nativeEvent.layout);
  meta.onParentLayout = (ev: any) => parentCalls.push({ x: ev.x, y: ev.y, width: ev.width, height: ev.height });
  state.layoutEntries.add(handle);

  let painted = { x: 53, y: 41, width: 180, height: 72 };
  let frame = { x: 10, y: 8, width: 60, height: 24 };
  const bn = {
    rect: () => painted,
    layoutFrame: () => frame,
  };

  for (const item of collectChangedLayouts(state, bn)) item.fn(item.ev);
  assert.deepEqual(layoutCalls, [{ x: 53, y: 41, width: 180, height: 72 }]);
  assert.deepEqual(parentCalls, [{ x: 10, y: 8, width: 60, height: 24 }]);

  // Changing transform (painted rect) without changing layoutFrame only re-fires onLayout
  painted = { x: 60, y: 45, width: 180, height: 72 };
  for (const item of collectChangedLayouts(state, bn)) item.fn(item.ev);
  assert.equal(layoutCalls.length, 2);
  assert.equal(parentCalls.length, 1);

  // Changing layoutFrame re-fires onParentLayout
  frame = { x: 12, y: 8, width: 60, height: 24 };
  for (const item of collectChangedLayouts(state, bn)) item.fn(item.ev);
  assert.equal(layoutCalls.length, 2);
  assert.equal(parentCalls.length, 2);
  assert.deepEqual(parentCalls[1], { x: 12, y: 8, width: 60, height: 24 });
});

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
