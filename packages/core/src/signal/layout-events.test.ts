import assert from 'node:assert/strict';
import { onTestFinished, test } from 'vitest';
import { createMockHost } from './mock-host.js';
import { createSignalSession } from './signal-driver.js';
import { createLayoutRounds, flushNodeLayoutListeners, readParentLayoutBox, sameLayoutBox } from './layout-events.js';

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

test('zero rectangles stay silent after the layout microtask and unmount ends delivery', async () => {
  const bn = createMockHost();
  const session = createSignalSession(bn);
  onTestFinished(() => session.dispose());
  let size = 0;
  bn.rect = () => ({ x: 10, y: 12, width: size, height: size });
  const widths = [];
  const root = { dispatchEvent: (_, event) => widths.push(event.width) };
  const element = (id) => ({ id });
  const apply = (...commands) => session.applyBatch({ commands }, root, element);
  apply(
    { op: 'create', id: 1, type: 'View', props: {} },
    { op: 'insert', id: 1, parent: null },
    { op: 'event', id: 1, type: 'layout', listener: { id: 1 } },
  );
  await Promise.resolve();
  assert.deepEqual(widths, []);
  size = 15;
  session.dispatchFromNative(root, element, null, 0, 'layout');
  assert.deepEqual(widths, [15]);
  // A keyed move keeps its listener, even when the host detached it first.
  size = 23;
  apply({ op: 'remove', id: 1 }, { op: 'insert', id: 1, parent: null });
  await Promise.resolve();
  session.dispatchFromNative(root, element, null, 0, 'layout');
  assert.deepEqual(widths, [15, 23]);
  // Renderer unmount detaches the node and retires its id in the same batch.
  apply({ op: 'remove', id: 1 }, { op: 'destroy', id: 1 });
  size = 32;
  await Promise.resolve();
  session.dispatchFromNative(root, element, null, 0, 'layout');
  assert.deepEqual(widths, [15, 23]);
});

test('a throwing layout listener leaves the box retryable and lets later listeners run', () => {
  const calls = [];
  const layoutListeners = new Set([{ handle: 1, listeners: new Map([['layout', new Set([1, 2])]]) }]);
  const flush = () =>
    flushNodeLayoutListeners({
      bn: { rect: () => ({ width: 10, height: 20 }) },
      layoutListeners,
      root: {
        dispatchEvent(id) {
          calls.push(id);
          if (calls.length === 1) throw new Error('first delivery failed');
        },
      },
      isDisposed: () => false,
    });
  flush();
  assert.deepEqual(calls, [1, 2]);
  flush();
  flush();
  assert.deepEqual(calls, [1, 2, 1, 2]);
});

test('a box that is hidden and shown again tells the app only about another size', () => {
  let box = { x: 0, y: 0, width: 100, height: 40 };
  const rec: any = { id: 1, handle: 'box', listeners: new Map([['layout', new Set([1])]]) };
  const heights: number[] = [];
  const show = (height: number) => {
    box = height ? { x: 0, y: 0, width: 100, height } : { x: 0, y: 0, width: 0, height: 0 };
    flushNodeLayoutListeners({
      bn: { rect: () => box },
      layoutListeners: new Set([rec]),
      root: { dispatchEvent: (_id: number, event: any) => heights.push(event.nativeEvent.layout.height) },
      boundElementFn: undefined,
      isDisposed: () => false,
    });
  };
  for (const height of [40, 0, 40]) show(height);
  assert.deepEqual(heights, [40]);
  for (const height of [0, 60]) show(height);
  assert.deepEqual(heights, [40, 60]);
});

test('100 changed boxes are read 100 times, and siblings look for their depth once', () => {
  let reads = 0;
  let steps = 0;
  let y = 0;
  const top = {};
  const parent = Object.defineProperty({}, 'parent', { get: () => ((steps += 1), top) });
  const bn: any = {
    localRect: () => ((reads += 1), { x: 0, y, width: 10, height: 10 }),
    layoutChanges: () => 0,
  };
  const recs = Array.from({ length: 100 }, (_, id) => ({
    id,
    handle: {},
    parent,
    listeners: new Map([['layout', new Set([id])]]),
  }));
  let calls = 0;
  const tell = createLayoutRounds({
    bn,
    layoutListeners: new Set(recs),
    elementFn: () => null,
    isDisposed: () => false,
    commits: () => 0,
  });
  for (y = 1; y <= 2; y++) tell({ dispatchEvent: () => (calls += 1) });
  assert.deepEqual([calls, reads, steps], [200, 200, 2]);
});
