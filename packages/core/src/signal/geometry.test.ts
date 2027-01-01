import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createGeometryReader } from './geometry.js';

test('readElementGeometry maps bn.offsetMetrics and resolves offsetParent by native key', () => {
  const rootHandle = { _key: 1 };
  const containerHandle = { _key: 2 };
  const childHandle = { _key: 3 };
  const fixedHandle = { _key: 4 };

  const rootRec = { id: 0, handle: rootHandle, destroyed: false, scrollLeft: 0, scrollTop: 0 };
  const containerRec = { id: 10, handle: containerHandle, destroyed: false, scrollLeft: 12, scrollTop: 34 };
  const childRec = { id: 11, handle: childHandle, destroyed: false, scrollLeft: 0, scrollTop: 0 };
  const fixedRec = { id: 12, handle: fixedHandle, destroyed: false, scrollLeft: 0, scrollTop: 0 };

  const nodes = new Map([
    [0, rootRec],
    [10, containerRec],
    [11, childRec],
    [12, fixedRec],
  ]);
  const byKey = new Map([
    [1, rootRec],
    [2, containerRec],
    [3, childRec],
    [4, fixedRec],
  ]);

  const bn = {
    rect(h: any) {
      if (h === childHandle) return { x: 180, y: 260, width: 160, height: 80 };
      if (h === fixedHandle) return { x: 40, y: 50, width: 100, height: 40 };
      return { x: 0, y: 0, width: 400, height: 800 };
    },
    offsetMetrics(h: any) {
      if (h === childHandle) {
        return {
          left: 16,
          top: 24,
          width: 80,
          height: 40,
          clientLeft: 2,
          clientTop: 2,
          clientWidth: 76,
          clientHeight: 36,
          parentKey: 2,
        };
      }
      if (h === fixedHandle) {
        return {
          left: 40,
          top: 50,
          width: 100,
          height: 40,
          clientLeft: 0,
          clientTop: 0,
          clientWidth: 100,
          clientHeight: 40,
          parentKey: 0,
        };
      }
      return {
        left: 0,
        top: 0,
        width: 400,
        height: 800,
        clientLeft: 0,
        clientTop: 0,
        clientWidth: 400,
        clientHeight: 800,
        parentKey: 0,
      };
    },
    scrollSize() {
      return { width: 200, height: 300 };
    },
  };

  const geo = createGeometryReader({ bn, nodes, byKey });
  const childGeom = geo.readElementGeometry(11);
  assert.deepEqual(childGeom, [180, 260, 160, 80, 16, 24, 80, 40, 2, 2, 76, 36, 0, 0, 200, 300, 10]);

  const fixedGeom = geo.readElementGeometry(12);
  assert.equal(Number.isNaN(fixedGeom[16]), true);
  assert.deepEqual(fixedGeom.slice(4, 8), [40, 50, 100, 40]);

  // Destroyed offsetParent resolves to NaN instead of a stale id
  containerRec.destroyed = true;
  assert.equal(Number.isNaN(geo.getOffsetMetrics(11).parentId), true);
});

test('getOffsetMetrics falls back cleanly when host omits bn.offsetMetrics', () => {
  const handle = { _key: 1 };
  const rec = { id: 5, handle, destroyed: false, scrollLeft: 0, scrollTop: 0 };
  const geo = createGeometryReader({
    bn: { rect: () => ({ x: 10, y: 20, width: 100, height: 50 }) },
    nodes: new Map([[5, rec]]),
    byKey: new Map([[1, rec]]),
  });
  const m = geo.getOffsetMetrics(5);
  assert.deepEqual(
    [m.left, m.top, m.width, m.height, m.clientLeft, m.clientTop, m.clientWidth, m.clientHeight],
    [10, 20, 100, 50, 0, 0, 100, 50],
  );
  assert.equal(Number.isNaN(m.parentId), true);
});

test('the offset of an element is the one of the core, in the same call as its scroll size', () => {
  const handle = {};
  const rec = { id: 5, handle, destroyed: false, scrollLeft: 25, scrollTop: -25 };
  let calls = 0;
  const size = { width: 600, height: 400, x: -400, y: 60 };
  const bn = { rect: () => ({ x: 0, y: 0, width: 200, height: 100 }), scrollSize: () => (calls++, size) };
  const geo = createGeometryReader({ bn, nodes: new Map([[5, rec]]), byKey: new Map() });
  assert.deepEqual(geo.readElementGeometry(5).slice(12, 16), [-400, 60, 600, 400]);
  assert.equal(calls, 1);
  assert.deepEqual(geo.getScrollOffset(5), { x: -400, y: 60 });
  // An installed app from before this has only the copy of the last event.
  const { x: _x, y: _y, ...old } = size;
  bn.scrollSize = () => old as typeof size;
  assert.deepEqual(geo.getScrollOffset(5), { x: 25, y: -25 });
});

test('one call to the core gives the whole record', () => {
  const box = { id: 5, handle: {}, destroyed: false };
  const parent = { id: 9, handle: {}, destroyed: false };
  const record = [180, 260, 160, 80, 16, 24, 80, 40, 7, 2, 70, 33, -30, 40, 200, 300];
  const calls: string[] = [];
  let key = 2;
  const bn = {
    elementGeometry: (handle: any) => (calls.push('elementGeometry'), [...(handle === box.handle ? record : []), key]),
    rect: () => calls.push('rect'),
    offsetMetrics: () => calls.push('offsetMetrics'),
    scrollSize: () => calls.push('scrollSize'),
  };
  const nodes = new Map([box, parent].map((rec) => [rec.id, rec]));
  const geo = createGeometryReader({ bn, nodes, byKey: new Map([[2, parent]]), rootRec: null } as any);
  assert.deepEqual(geo.readElementGeometry(5), [...record, 9]);
  assert.deepEqual(calls, ['elementGeometry']);
  // No offsetParent, one that JavaScript does not know, and one that is gone.
  for (key of [0, 3]) assert.ok(Number.isNaN(geo.readElementGeometry(5)[16]));
  key = 2;
  parent.destroyed = true;
  assert.ok(Number.isNaN(geo.readElementGeometry(5)[16]));
});

test('an installed app without that call is asked for the parts, as before', () => {
  const rec = { id: 5, handle: {}, destroyed: false };
  const calls: string[] = [];
  const bn = {
    rect: () => (calls.push('rect'), { x: 1, y: 2, width: 30, height: 40 }),
    scrollSize: () => (calls.push('scrollSize'), { width: 50, height: 60, x: 7, y: 8 }),
  };
  const geo = createGeometryReader({ bn, nodes: new Map([[5, rec]]), byKey: new Map(), rootRec: null } as any);
  assert.deepEqual(geo.readElementGeometry(5), [1, 2, 30, 40, 1, 2, 30, 40, 0, 0, 30, 40, 7, 8, 50, 60, NaN]);
  assert.deepEqual(calls, ['rect', 'rect', 'scrollSize']);
});
