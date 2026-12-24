import assert from 'node:assert/strict';
import { test } from 'vitest';
import { alignmentOf, type Layout } from './alignment.ts';

type Rect = [number, number, number, number];
/** The position of child `at` on both axes: `[in a line?, positions]`. */
const place = (at: number, parent: Layout | null, children: { rect: Rect; layout?: Layout }[]) => {
  const line = children.map((c, i) => ({
    path: `0/${i}`,
    rect: c.rect,
    layout: parent ? { display: 'block', position: 'static', ...c.layout } : undefined,
  }));
  const box = { path: '0', rect: [0, 0, 300, 100], layout: parent ?? undefined };
  return ([0, 1] as const).map((axis) => {
    const { inLine, parts, open } = alignmentOf(axis, line[at]!, box, line, 0.5);
    assert.equal(!!open, parts.length > 1);
    return [inLine, parts];
  });
};
const two = [{ rect: [0, 0, 40, 20] as Rect }, { rect: [40, 0, 40, 20] as Rect }];
const flex = (style: Layout) => ({ display: 'flex', flexDirection: 'row', flexWrap: 'nowrap', ...style });
const first = (style: Layout) => place(0, flex(style), two).map(([, parts]) => parts);
const ANY = [0, 0.5, 1];

test('a flex row places its children by justify-content and align-items', () => {
  assert.deepEqual(place(0, flex({}), two), [
    [true, [0]],
    [false, [0]],
  ]);
  assert.deepEqual(first({ justifyContent: 'center', alignItems: 'center' }), [[0.5], [0.5]]);
  assert.deepEqual(first({ justifyContent: 'flex-end', alignItems: 'flex-end' }), [[1], [1]]);
  assert.deepEqual(first({ flexDirection: 'row-reverse' }), [[1], [0]]);
  assert.deepEqual(first({ direction: 'rtl' }), [[1], [0]]);
  assert.deepEqual(first({ direction: 'rtl', flexDirection: 'row-reverse' }), [[0], [0]]);
  const between = flex({ justifyContent: 'space-between' });
  assert.deepEqual(
    [0, 1].map((i) => place(i, between, two)[0]),
    [
      [true, [0]],
      [true, [1]],
    ],
  );
});

test('a flex column swaps the axes', () => {
  const column = [{ rect: [0, 0, 40, 20] as Rect }, { rect: [0, 20, 40, 20] as Rect }];
  const style = flex({ flexDirection: 'column', justifyContent: 'flex-end', alignItems: 'center' });
  assert.deepEqual(place(0, style, column), [
    [false, [0.5]],
    [true, [1]],
  ]);
});

test('align-self and auto margins come before the parent', () => {
  const own = (layout: Layout) =>
    place(1, flex({ alignItems: 'center' }), [two[0]!, { ...two[1]!, layout }]).map(([, parts]) => parts);
  assert.deepEqual(own({ alignSelf: 'flex-end' }), [[0], [1]]);
  assert.deepEqual(own({ alignSelf: 'auto' }), [[0], [0.5]]);
  assert.deepEqual(own({ autoMargins: ['left'] }), [[1], [0.5]]);
  assert.deepEqual(own({ autoMargins: ['left', 'right', 'top'] }), [[0.5], [1]]);
});

test('a block parent stacks from the top, at the start unless margins are auto', () => {
  const block = (layout?: Layout) => place(0, { display: 'block' }, [{ rect: [0, 0, 40, 20], layout }]);
  assert.deepEqual(block()[0], [false, [0]]);
  assert.deepEqual(block({ autoMargins: ['left', 'right'] })[0], [false, [0.5]]);
  assert.deepEqual(block()[1], [true, [0]]);
});

test('what the styles do not decide stays open', () => {
  assert.deepEqual(first({ flexWrap: 'wrap' }), [ANY, ANY]);
  assert.deepEqual(first({ alignItems: 'baseline' }), [[0], ANY]);
  assert.deepEqual(place(0, { display: 'grid' }, two)[0], [true, ANY]);
  assert.deepEqual(place(0, flex({}), [{ ...two[0]!, layout: { position: 'absolute' } }])[0], [false, ANY]);
});

test('without styles the free space in Chromium decides', () => {
  const box = (rect: Rect, ...more: Rect[]) =>
    place(
      0,
      null,
      [rect, ...more].map((r) => ({ rect: r })),
    );
  assert.deepEqual(
    box([10, 0, 40, 20]).map(([, p]) => p),
    [[0], [0]],
  );
  assert.deepEqual(
    box([250, 70, 40, 20]).map(([, p]) => p),
    [[1], [1]],
  );
  // The taller sibling shows that the box is centered. Alone it could also fill its padding box.
  assert.deepEqual(box([0, 40, 40, 20], [50, 10, 40, 80])[1], [false, [0.5]]);
  assert.deepEqual(box([0, 40, 40, 20])[1], [false, ANY]);
});

test('a flex item without an area counts for the free space, one that is not laid out does not', () => {
  const boxes = (between: Layout, width = 0) => [
    two[0]!,
    { rect: [150, 0, width, 0] as Rect, layout: between },
    { rect: [260, 0, 40, 20] as Rect },
  ];
  const last = (style: Layout, between: Layout) => place(2, flex(style), boxes(between))[0]![1];
  const at = (value: string, between: Layout = {}) => last({ justifyContent: value }, between);
  // The first box, the empty one and the last one: 5/6 and 3/4 of the free space are before the last.
  assert.deepEqual([at('space-around'), at('space-evenly'), at('space-between')], [[2.5 / 3], [3 / 4], [1]]);
  for (const out of [{ display: 'none' }, { position: 'absolute' }])
    assert.deepEqual([at('space-around', out), at('space-evenly', out)], [[1.5 / 2], [2 / 3]]);
  // One auto margin on the empty item, one on the last box: all of it is before the last.
  assert.deepEqual(place(0, flex({}), boxes({ autoMargins: ['left', 'right'] }))[0], [true, [0]]);
  assert.deepEqual(place(2, flex({}), boxes({ autoMargins: ['left', 'right'] }))[0], [true, [1]]);
});

test('text or a pseudo-element beside the boxes takes a share too, so the shares are open', () => {
  assert.deepEqual(first({ justifyContent: 'space-around', looseItems: true }), [ANY, [0]]);
  assert.deepEqual(first({ justifyContent: 'center', looseItems: true }), [[0.5], [0]]);
});
