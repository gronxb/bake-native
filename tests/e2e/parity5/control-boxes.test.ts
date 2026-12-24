import assert from 'node:assert/strict';
import { test } from 'vitest';
import { compareTrees, describe } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { geometryOutcome } from './geometry-outcome.ts';

type Rect = [number, number, number, number];
type Page = Record<string, Rect>;
/** `0/0/0` is the control. */
const dump = (page: Page) => ({
  document: [300, 100],
  nodes: Object.entries(page).map(([path, rect]) => ({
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
  })),
});
const compare = (web: Page, moved: Partial<Page>) => {
  const native = dump({ ...web, ...moved } as Page);
  return { native, tree: compareTrees(native, dump(web), { scale: 1, platform: 'ios' }) };
};
const ok = (web: Page, moved: Partial<Page>) => compare(web, moved).tree.ok;

/** A row with a 40 x 20 switch and a label after it. */
const start: Page = {
  '0': [0, 0, 300, 100],
  '0/0': [0, 10, 300, 20],
  '0/0/0': [0, 10, 40, 20],
  '0/0/1': [44, 10, 100, 20],
};
/** The same with a 13 x 13 checkbox, centered beside a 20 px label. */
const centered: Page = { ...start, '0/0/0': [0, 13.5, 13, 13], '0/0/1': [17, 10, 100, 20] };
/** A 51 x 31 switch in its place: the row is 11 px taller, the label goes 38 px right and 5.5 px down. */
const larger: Partial<Page> = { '0/0': [0, 10, 300, 31], '0/0/0': [0, 10, 51, 31], '0/0/1': [55, 15.5, 100, 20] };

test('a control of another size may push its label and make the row taller', () => {
  assert.equal(ok(start, { '0/0': [0, 10, 300, 31], '0/0/0': [0, 10, 51, 31], '0/0/1': [55, 10, 100, 20] }), true);
  // At the end of the row the control grows to the left and takes the label's width.
  const end: Page = { ...start, '0/0/0': [260, 10, 40, 20], '0/0/1': [0, 10, 260, 20] };
  assert.equal(ok(end, { '0/0/0': [249, 10, 51, 20], '0/0/1': [0, 10, 249, 20] }), true);
});

test('a row 5 px too low is a difference, also with a resized control in it', () => {
  const { tree } = compare(start, { '0/0': [0, 15, 300, 20], '0/0/0': [0, 15, 51, 20], '0/0/1': [55, 15, 100, 20] });
  assert.equal(tree.ok, false);
  assert.match(describe(tree).join('\n'), /rect 0\/0 y/);
});

test('a control in the wrong place is a difference, at its own size and at another', () => {
  for (const control of [
    [3, 10, 40, 20],
    [3, 10, 51, 20],
    [0, 14, 51, 20],
  ] as Rect[]) {
    const { tree } = compare(start, { '0/0/0': control });
    assert.equal(tree.ok, false, control.join());
    assert.match(describe(tree).join('\n'), /platform control in the wrong place/);
  }
});

test('a label pushed by a larger switch and centered in the taller row is explained by the switch', () => {
  const { native, tree } = compare(centered, larger);
  assert.equal(tree.ok, true, describe(tree).join('\n'));
  // It counts as the control's size, never as within 0.5 px.
  const geometry = exactGeometry(native.nodes, dump(centered).nodes, new Set(['control']));
  const { result, withinHalfPx } = geometryOutcome({ geometry, structure: tree, pixels: { hydrated: { ok: true } } });
  assert.deepEqual([result, withinHalfPx], ['controlSize', false]);
});

test('1 px beside that place is a difference in every direction', () => {
  for (const label of [
    [54, 15.5, 100, 20],
    [56, 15.5, 100, 20],
    [55, 14.4, 100, 20],
    [55, 16.6, 100, 20],
    // Towards the control instead of away from it, and a label of another size.
    [-21, 15.5, 100, 20],
    [55, 15.5, 101, 20],
  ] as Rect[])
    assert.equal(ok(centered, { ...larger, '0/0/1': label }), false, label.join());
});

test('a row that grew by more than the control did does not center the label', () => {
  assert.equal(ok(centered, { ...larger, '0/0': [0, 10, 300, 41], '0/0/1': [55, 20.5, 100, 20] }), false);
});
