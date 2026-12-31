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

/**
 * A row of the `inbox-settings` page in CSS px: Chromium's 51 x 31 switch with a label centered beside it.
 * The box around it has its free space below the row, so the row stands at its start.
 */
const switches: Page = {
  '0': [33, 700, 336, 220],
  '0/0': [33, 729, 336, 31],
  '0/0/0': [33, 729, 51, 31],
  '0/0/1': [94, 734.5, 224.5, 20],
};
/** On iOS 26 the system draws 63 x 28: the row is 3 px lower, the label goes 12 px right and 1.5 px up. */
const system: Partial<Page> = { '0/0': [33, 729, 336, 28], '0/0/0': [33, 729, 63, 28], '0/0/1': [106, 733, 224.5, 20] };

test('a label pushed by the wider, lower system switch and centered in the lower row is explained by it', () => {
  const { tree } = compare(switches, system);
  assert.equal(tree.ok, true, describe(tree).join('\n'));
});

/** What the judge says of the label, which is the only box with a fault. */
const labelFault = (web: Page, moved: Partial<Page>) => {
  const { tree } = compare(web, moved);
  assert.equal(tree.ok, false);
  assert.match(describe(tree).join('\n'), /^rect 0\/0\/1 [^\n]*$/);
};

test('a label further than the system switch explains is a difference in every direction', () => {
  for (const label of [
    [105, 733, 224.5, 20],
    [107, 733, 224.5, 20],
    [106, 731.9, 224.5, 20],
    // Not 734.5, Chromium's own place: the judge takes a label that only follows the control's right edge as
    // carried by it, with this change and without.
    [106, 734.1, 224.5, 20],
    [106, 735.6, 224.5, 20],
    [82, 733, 224.5, 20],
    [106, 733, 226, 20],
  ] as Rect[])
    labelFault(switches, { ...system, '0/0/1': label });
});

test('a control of a size that is not the one of the system switch does not center a label in a lower row', () => {
  // The label stands where each of these widths would push it.
  for (const width of [55, 61.9, 64.1, 70]) {
    const moved: Partial<Page> = { '0/0/0': [33, 729, width, 28], '0/0/1': [94 + width - 51, 733, 224.5, 20] };
    labelFault(switches, { ...system, ...moved });
  }
  // The right width, but another height.
  const lower: Partial<Page> = {
    '0/0': [33, 729, 336, 25],
    '0/0/0': [33, 729, 63, 25],
    '0/0/1': [106, 731.5, 224.5, 20],
  };
  labelFault(switches, { ...system, ...lower });
  // A checkbox of 40 x 31 that changes by the same amounts is no switch.
  const box: Page = { ...switches, '0/0/0': [33, 729, 40, 31], '0/0/1': [83, 734.5, 224.5, 20] };
  labelFault(box, { ...system, '0/0/0': [33, 729, 52, 28], '0/0/1': [95, 733, 224.5, 20] });
});

test('a row that is lower by more than the system switch does not center the label', () => {
  assert.equal(ok(switches, { ...system, '0/0': [33, 729, 336, 24], '0/0/1': [106, 731, 224.5, 20] }), false);
});

test('a centered control drawn at the start is off by half its added width', () => {
  // A 40 px switch in the center of a 300 px box: 51 px wide it starts at 124.5, not at 130 or 119.
  const web: Page = { '0': [0, 0, 300, 100], '0/0': [0, 0, 300, 20], '0/0/0': [130, 0, 40, 20] };
  const at = (x: number, layout: object) => {
    const reference = dump(web);
    reference.nodes[1] = {
      ...reference.nodes[1]!,
      layout: { display: 'flex', flexDirection: 'row', ...layout },
    } as any;
    reference.nodes[2] = { ...reference.nodes[2]!, layout: { position: 'static' } } as any;
    return compareTrees(dump({ ...web, '0/0/0': [x, 0, 51, 20] }), reference, { platform: 'ios' });
  };
  const center = { justifyContent: 'center' };
  assert.equal(at(124.5, center).ok, true);
  for (const x of [130, 119]) assert.equal(at(x, center).ok, false, String(x));
  // Without a single answer on Chromium's side all three pass, and the output says so.
  assert.equal(at(130, { flexWrap: 'wrap' }).ok, true);
  assert.deepEqual(at(130, { flexWrap: 'wrap' }).openPlaces, ['0/0/0 x at 0 (flex, static)']);
  assert.deepEqual(at(124.5, center).openPlaces, []);
});

/** `0/0/0` is not displayed in Chromium; on native it is `control`, with a child in `child`. */
const notShown = (control: Rect, child: Rect, display = 'none') => {
  const web = dump({ '0': [0, 0, 300, 100], '0/0': [0, 0, 300, 100], '0/0/0': [0, 0, 0, 0], '0/0/0/0': [0, 0, 0, 0] });
  Object.assign(web.nodes[2]!, { display });
  const native = dump({ '0': [0, 0, 300, 100], '0/0': [0, 0, 300, 100], '0/0/0': control, '0/0/0/0': child });
  return compareTrees(native, web, { platform: 'ios' });
};

test('an empty control that Chromium does not display has no place, and is named', () => {
  const tree = notShown([0, 90, 300, 0], [0, 0, 0, 0]);
  assert.equal(tree.ok, true, describe(tree).join('\n'));
  assert.deepEqual(tree.emptyBoxes, ['0/0/0']);
});

test('a child that overflows the empty control is a difference', () => {
  const tree = notShown([0, 90, 300, 0], [0, 90, 30, 20]);
  assert.equal(tree.ok, false);
  assert.match(describe(tree).join('\n'), /Chromium shows no such box: 0\/0\/0\/0/);
});

test('an empty control is not excused where Chromium has a box or displays the element', () => {
  assert.equal(ok(start, { '0/0/0': [0, 90, 40, 0] }), false);
  const tree = notShown([0, 90, 300, 0], [0, 0, 0, 0], 'block');
  assert.deepEqual([tree.ok, tree.emptyBoxes], [false, []]);
});

test('a control with an area that Chromium does not show is a difference, whatever its size', () => {
  for (const display of ['none', 'block']) {
    const tree = notShown([0, 0, 140, 34], [0, 0, 0, 0], display);
    assert.equal(tree.ok, false);
    assert.match(describe(tree).join('\n'), /Chromium shows no such box: 0\/0\/0 /);
  }
});

test('a control that Chromium shows and native does not is a difference', () => {
  // In its right place, and the label moved left by its width: only the missing control is wrong.
  for (const size of [
    [0, 0],
    [40, 0],
    [0, 20],
  ] as const) {
    const label: Rect = [4 + size[0], 10, 100, 20];
    const { tree } = compare(start, { '0/0/0': [0, 10, ...size], '0/0/1': label });
    assert.equal(tree.ok, false, String(size));
    assert.match(describe(tree).join('\n'), /native shows no such control: 0\/0\/0 /);
  }
});

test('a control without a parent in the dump may keep any side, and is named', () => {
  const at = (x: number) => {
    const page = (rect: Rect) => {
      const d = dump({ '0': [0, 0, 300, 100], '1': rect });
      d.nodes[1]!.role = 'control';
      return d;
    };
    return compareTrees(page([x, 100, 51, 20]), page([100, 100, 40, 20]), { platform: 'ios' });
  };
  for (const x of [100, 94.5, 89]) assert.equal(at(x).ok, true, String(x));
  assert.deepEqual(at(89).openPlaces, ['1 x at 1 (no parent in the dump)']);
  assert.equal(at(80).ok, false);
});
