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
