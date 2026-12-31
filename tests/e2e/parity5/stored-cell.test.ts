import assert from 'node:assert/strict';
import { test } from 'vitest';
import { judgeStoredBoxes } from './stored-cell.ts';

const node = (rect: number[]) => ({
  path: '0',
  tag: 'div',
  rect,
  color: '#000000ff',
  background: '#00000000',
  fontSize: 16,
  fontWeight: 400,
  lines: null,
});
const judge = (native: number[], web: number[]) =>
  judgeStoredBoxes({ nodes: [node(native)] }, { nodes: [node(web)] }, { scale: 1, platform: 'windows' });

test('a stored box is judged where the host paints it, and exactly by its raw rect', () => {
  // From a stored tab: 0.006 px apart. Chromium paints it from 519 to 761, 242 px wide.
  const { tr, geometry } = judge([518.5999755859375, 61, 242.796875, 34], [518.59375, 61, 242.796875, 34]);
  assert.equal(tr.ok, true);
  assert.deepEqual(
    geometry.differences.map((d) => [d.field, d.native, d.web]),
    [['rect.x', 518.5999755859375, 518.59375]],
  );
});

test('a box one pixel off stays a difference', () => {
  assert.equal(judge([519.6, 61, 242.8, 34], [518.59375, 61, 242.796875, 34]).tr.ok, false);
});
