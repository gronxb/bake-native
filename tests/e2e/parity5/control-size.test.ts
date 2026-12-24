import assert from 'node:assert/strict';
import { test } from 'vitest';
import { compareTrees } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { geometryOutcome } from './geometry-outcome.ts';

type Rect = [number, number, number, number];
/** A row with a switch and its label, then the next row with a text. Rects as Chromium has them. */
const page: Record<string, Rect> = {
  '0': [0, 0, 300, 100],
  '0/0': [0, 0, 300, 20],
  '0/0/0': [0, 0, 40, 20],
  '0/0/1': [44, 0, 100, 20],
  '0/1': [0, 20, 300, 30],
  '0/1/0': [10, 25, 80, 20],
};
/** The same with a switch that is 11 px higher and wider: the label and the next row move along. */
const resized: Record<string, Rect> = {
  '0/0': [0, 0, 300, 31],
  '0/0/0': [0, 0, 51, 31],
  '0/0/1': [55, 0, 100, 20],
  '0/1': [0, 31, 300, 30],
  '0/1/0': [10, 36, 80, 20],
};
const outcome = (moved: Record<string, Rect>, extra: Record<string, object> = {}) => {
  const nodes = (rects: Record<string, Rect>, more: Record<string, object> = {}) =>
    Object.entries(rects).map(([path, rect]) => ({
      path,
      tag: 'div',
      sel: path,
      rect,
      role: path === '0/0/0' ? 'control' : 'box',
      color: '#000000ff',
      background: '#00000000',
      fontSize: 16,
      fontWeight: 400,
      lines: null,
      ...more[path],
    }));
  const web = { document: [300, 100], nodes: nodes(page) };
  const native = { document: [300, 100], nodes: nodes({ ...page, ...moved }, extra) };
  const tree = compareTrees(native, web, { scale: 1, platform: 'ios' });
  const geometry = exactGeometry(native.nodes, web.nodes, new Set(['control']));
  assert.equal(tree.ok, true, 'the tree check accepts the cell');
  const report = { geometry, structure: tree, pixels: { hydrated: { ok: true } } };
  return geometryOutcome(JSON.parse(JSON.stringify(report)));
};

test('a cell where a control size explains every box above 0.5 px has its own result', () => {
  const { result, withinHalfPx, largest } = outcome(resized);
  assert.deepEqual([result, withinHalfPx, largest], ['controlSize', false, 11]);
  // A small difference elsewhere stays visible beside it.
  const small = outcome({ ...resized, '0': [0, 0.3, 300, 100] });
  assert.deepEqual([small.result, small.largestWithin], ['controlSize', 0.3]);
});

test('one other box above 0.5 px makes it a normal failure', () => {
  // Small steps that the tree check allows one by one, 0.4 px per level, add up to 0.8 px.
  const text = outcome({ ...resized, '0/1': [0.4, 31, 300, 30], '0/1/0': [10.8, 36, 80, 20] });
  assert.deepEqual([text.result, text.withinHalfPx], ['farther', false]);
});

test('a row in the wrong place is a normal failure, also with a resized control in it', () => {
  const row = { '0/0': [0, 5, 300, 20], '0/0/0': [0, 5, 51, 20], '0/0/1': [55, 5, 100, 20] } satisfies Record<
    string,
    Rect
  >;
  assert.equal(outcome(row).result, 'farther');
});

test('a control of the right size in the wrong place explains nothing', () => {
  assert.equal(outcome({ '0/0/0': [3, 0, 40, 20] }).result, 'farther');
});

test('a clip has to follow an explained box, and a missing one is never a size', () => {
  const clip = (native: Rect | null, web: Rect) => {
    const geometry = exactGeometry(
      [
        { path: '0', role: 'control', rect: [0, 0, 51, 31] },
        { path: '1', rect: [0, 31, 10, 10], clip: native },
      ],
      [
        { path: '0', rect: [0, 0, 40, 20] },
        { path: '1', rect: [0, 20, 10, 10], clip: web },
      ],
      new Set(['control']),
    );
    const rects = [{ path: '0', platform: true, native: [0, 0, 51, 31], web: [0, 0, 40, 20] }];
    const structure = { shape: [], rects, paint: [], fonts: [] };
    return geometryOutcome({ geometry, structure, pixels: { hydrated: { ok: true } } }).result;
  };
  assert.equal(clip([0, 31, 10, 10], [0, 20, 10, 10]), 'controlSize');
  assert.equal(clip([0, 31, 10, 5], [0, 20, 10, 10]), 'farther');
  assert.equal(clip(null, [0, 20, 10, 10]), 'notDistance');
});
