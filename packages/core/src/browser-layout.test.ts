import assert from 'node:assert/strict';
import { test } from 'vitest';
import { browserFrame } from './browser-layout.js';

test('layout uses the parent border box even when it is not the offset parent', () => {
  const stage = { offsetLeft: 40, offsetTop: 10, clientLeft: 4, clientTop: 4 };
  const parent = { offsetParent: stage, offsetLeft: 12, offsetTop: 8 };
  const style = {
    width: '48.5px',
    height: '20px',
    boxSizing: 'content-box',
    paddingLeft: '4px',
    paddingRight: '4px',
    paddingTop: '0px',
    paddingBottom: '0px',
    borderLeftWidth: '2px',
    borderRightWidth: '2px',
    borderTopWidth: '2px',
    borderBottomWidth: '2px',
  };
  const box = {
    ownerDocument: { defaultView: { getComputedStyle: () => style } },
    offsetParent: stage,
    offsetLeft: 24,
    offsetTop: 18,
    getClientRects: () => [{}],
  };
  assert.deepEqual(browserFrame(box, parent), { x: 12, y: 10, width: 60.5, height: 24 });
  assert.deepEqual(browserFrame({ ...box, getClientRects: () => [] }, parent), { x: 0, y: 0, width: 0, height: 0 });
});

test('a shared scroll source supplies fractional pre-transform layout coordinates', () => {
  const source = {};
  class Timeline {
    source = source;
    startOffset: { value: number };
    endOffset: { value: number };
    constructor({ subject, axis }) {
      const [start, end] = subject[axis];
      this.startOffset = { value: start };
      this.endOffset = { value: end };
    }
  }
  const parent = { x: [12, 120], y: [20.5, 100] };
  const box = { ownerDocument: { defaultView: { ViewTimeline: Timeline } }, x: [24.75, 110], y: [44.5, 69] };
  assert.deepEqual(browserFrame(box, parent), { x: 12.75, y: 24, width: 85.25, height: 24.5 });
});
