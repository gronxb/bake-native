import { describe, expect, test } from 'vitest';
import { compareTrees } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { cutTo, inPage, pairRows, shownPage, windowAround, withUnseenBoxes } from './page-view.ts';

const node = (path: string, rect: number[], more: Record<string, unknown> = {}) => ({
  path,
  tag: 'div',
  rect,
  text: '',
  fontSize: 12,
  fontWeight: 400,
  color: '#000000ff',
  background: '#00000000',
  lines: null,
  ...more,
});
const geometry = (native: any[], web: any[]) => exactGeometry(native, web, new Set()).differences.map((d) => d.field);

describe('the cut at the edge of the screen', () => {
  const compare = (native: any, web: any, scroll = [0, 0]) =>
    compareTrees(
      { viewport: [400, 700], nodes: [node('0', native.rect, { visibleRect: native.visible })] },
      { viewport: [400, 700], scroll, nodes: [node('0', web.rect, { clip: web.clip })] },
    ).rects.map((r: any) => [r.props, r.native, r.web]);
  const box = [0, 600, 400, 300];

  test('a box that runs out of the screen is cut at the same edge on both sides', () => {
    expect(compare({ rect: box, visible: [0, 600, 400, 100] }, { rect: box })).toEqual([]);
    // A host that does not cut at the screen says the same.
    expect(compare({ rect: box, visible: box }, { rect: box })).toEqual([]);
    // A page scrolled by 100 shows 100 px more of it.
    expect(compare({ rect: box, visible: [0, 600, 400, 200] }, { rect: box }, [0, 100])).toEqual([]);
  });

  test('planted: a box cut wrongly inside the screen still fails', () => {
    const wrong = compare({ rect: box, visible: [0, 600, 400, 98] }, { rect: box });
    expect(wrong).toEqual([[['visibleHeight'], [0, 600, 400, 98], [0, 600, 400, 100]]]);
    const inner = [0, 100, 400, 50];
    expect(compare({ rect: inner, visible: [0, 100, 399, 50] }, { rect: inner })).toHaveLength(1);
    expect(compare({ rect: inner, visible: inner }, { rect: inner, clip: [0, 100, 400, 40] })).toHaveLength(1);
  });

  test('planted: a wrong box below the edge still fails by geometry', () => {
    expect(geometry([node('0', [0, 800, 400, 51])], [node('0', [0, 800, 400, 50])])).toEqual(['rect.height']);
    expect(compare({ rect: [0, 800, 400, 51], visible: [0, 0, 0, 0] }, { rect: [0, 800, 400, 50] })).toHaveLength(1);
  });

  test('two sides of a fractional height are cut at the shorter one', () => {
    expect(shownPage({ viewport: [400, 696.333] }, { viewport: [400, 696] })).toEqual([0, 0, 400, 696]);
    expect(shownPage({ viewport: [400, 696.667] }, { viewport: [400, 697], scroll: [5, 9] })).toEqual([
      5, 9, 400, 696.667,
    ]);
    expect(shownPage({}, { viewport: [400, 697] })).toBe(null);
    expect(cutTo([0, 0, 10, 10], [20, 20, 5, 5]).slice(2)).toEqual([0, 0]);
  });
});

test('the colour of a placeholder is compared where the dump has it', () => {
  const field = (color?: string) => ({ shows: 'placeholder', text: 'Name', ...(color ? { color } : {}) });
  const compare = (color?: string) =>
    compareTrees(
      { nodes: [node('0', [0, 0, 100, 20], { role: 'input', lines: 1, field: field(), placeholderColor: color })] },
      { nodes: [node('0', [0, 0, 100, 20], { lines: 1, field: field('#757575ff') })] },
    );
  const wrong = (color: string) => compare(color).paint.map((p: any) => p.prop);
  expect(wrong('#757575ff')).toEqual([]);
  // No value in the dump: reported by name, not counted as equal.
  expect([compare().placeholdersNotCompared, compare('#757575ff').placeholdersNotCompared]).toEqual([['0'], []]);
  expect(wrong('#99a1b3ff')).toEqual(['placeholder color']);
});

describe('a Modal over an embedded root', () => {
  const dump = { scale: 3, viewport: [402, 758], window: [402, 874], viewportInWindow: [0, 116, 402, 758] };
  const page = node('0', [0, 0, 402, 758]);
  const menu = node('1', [60, 176, 224, 155], { inPresentedWindow: true, visibleRect: [60, 176, 224, 155] });

  test('its boxes are in page coordinates, the page itself stays', () => {
    const nodes = inPage([page, menu], windowAround(dump, [page, menu]));
    expect(nodes[0]).toBe(page);
    expect(nodes[1]).toMatchObject({ rect: [60, 60, 224, 155], visibleRect: [60, 60, 224, 155] });
    expect(menu.rect).toEqual([60, 176, 224, 155]);
    expect(geometry(nodes, [page, node('1', [60, 60, 224, 155])])).toEqual([]);
  });

  test('planted: a menu 1 px off, or placed by the root, still fails', () => {
    for (const y of [177, 60]) {
      const nodes = [page, { ...menu, rect: [60, y, 224, 155] }];
      expect(geometry(inPage(nodes, windowAround(dump, nodes)), [page, node('1', [60, 60, 224, 155])])).toEqual([
        'rect.y',
      ]);
    }
  });

  // Android's test host: a page of 392 dp in a window of 411, under a status bar of 24.
  test('planted: a Modal laid out in the size of the page, not of its window, fails', () => {
    const android = {
      scale: 2.625,
      viewport: [392, 784],
      window: [411.429, 914.286],
      viewportInWindow: [0, 24, 392, 784],
    };
    const judge = (rect: number[]) => {
      const nodes = [node('0', [0, 0, 392, 784]), node('1', rect, { inPresentedWindow: true })];
      const web = [node('0', [0, 0, 392, 784]), node('1', [0, -24, 411.429, 914.286])];
      return geometry(inPage(nodes, windowAround(android, nodes)), web);
    };
    expect(judge([0, 0, 411.429, 914.286])).toEqual([]);
    expect(judge([0, 0, 392, 784])).toEqual(['rect.width', 'rect.height']);
  });

  test('without a Modal, or with a root that fills the window, nothing moves', () => {
    expect(windowAround(dump, [page])).toBe(null);
    expect(windowAround({ ...dump, viewportInWindow: [0, 0, 402, 874] }, [menu])).toBe(null);
    expect(windowAround({ ...dump, window: undefined }, [menu])).toBe(null);
  });
});

describe('the box of an invisible view', () => {
  const dump = { scale: 3, viewport: [402, 758], window: [402, 874], viewportInWindow: [0, 116, 402, 758] };
  const box = [261, 326.755, 18, 18];
  const ring = (more = {}) =>
    node('0', [0, 0, 0, 0], {
      coreRect: box,
      viewFrame: [261, 442.667, 18, 18],
      visibleRect: [0, 0, 0, 0],
      inWindow: true,
      isHidden: false,
      alpha: 0,
      ...more,
    });
  const web = (more = {}) => [node('0', box, { unseen: true, ...more })];
  const judged = (native: any, chromium: any[], scroll = [0, 0]) =>
    geometry(withUnseenBoxes([native], { nodes: chromium, scroll }, dump), chromium);

  test('is compared where both sides hide it', () => {
    expect(judged(ring(), web())).toEqual([]);
    expect(judged(ring({ viewFrame: [261, 342.667, 18, 18] }), web(), [0, 100])).toEqual([]);
    // Planted: the host scrolled 1 px less than Chromium.
    expect(judged(ring({ viewFrame: [261, 343.667, 18, 18] }), web(), [0, 100])).toEqual(['rect.y']);
    const presented = ring({ inPresentedWindow: true, coreRect: [261, 442.75, 18, 18] });
    expect(judged(presented, web({ rect: [261, 326.75, 18, 18] }))).toEqual([]);
  });

  test('planted: another place, another size, or hidden on native only still fails', () => {
    expect(judged(ring({ viewFrame: [261, 443.667, 18, 18] }), web())).toEqual(['rect.y']);
    expect(judged(ring({ coreRect: [261, 326.755, 19, 18], viewFrame: [261, 442.667, 19, 18] }), web())).toEqual([
      'rect.width',
    ]);
    expect(judged(ring(), web({ unseen: undefined }))).not.toEqual([]);
    expect(judged(ring({ isHidden: true }), web())).not.toEqual([]);
    expect(judged(ring({ inWindow: false }), web())).not.toEqual([]);
    expect(judged(ring({ alpha: 0.5 }), web())).not.toEqual([]);
  });
});

describe('the rows of a virtualized list', () => {
  // [item, y] in the order of the tree.
  const list = (rows: [string, number][], position = 'absolute') =>
    rows.flatMap(([text, y], i) => [
      node(`0/${i}`, [0, y, 300, 40], { layout: { position } }),
      node(`0/${i}/0`, [10, y, 50, 20], { text }),
    ]);
  const native = list([
    ['a', 100],
    ['b', 140],
    ['c', 180],
  ]);
  const judged = (chromium: any[]) => {
    const { nodes, lists } = pairRows(native, chromium);
    return [geometry(native, nodes).length, lists];
  };

  test('a recycled row is compared with the row at its place', () => {
    const web = list([
      ['c', 180],
      ['a', 100],
      ['b', 140],
    ]);
    web[3] = { ...web[3], layers: [{ path: '0/0', rect: [0, 0, 1, 1], paints: true }] } as any;
    expect(judged(web)).toEqual([0, [{ path: '0', rows: 3, paired: 3 }]]);
    const paired = pairRows(native, web).nodes as any[];
    expect(paired.map((n) => n.path)).toEqual(['0/2', '0/2/0', '0/0', '0/0/0', '0/1', '0/1/0']);
    expect(paired[3].layers[0].path).toBe('0/2');
  });

  test('planted: rows swapped on screen, a moved row, another text and rows in the flow stay as they are', () => {
    const swapped = list([
      ['a', 140],
      ['b', 100],
      ['c', 180],
    ]);
    const moved = list([
      ['c', 181],
      ['a', 100],
      ['b', 140],
    ]);
    const other = list([
      ['x', 180],
      ['a', 100],
      ['b', 140],
    ]);
    const flow = list(
      [
        ['c', 180],
        ['a', 100],
        ['b', 140],
      ],
      'static',
    );
    for (const web of [swapped, moved, other, flow, list([['c', 180]])]) {
      const [differences, lists] = judged(web) as [number, unknown[]];
      expect(differences).toBeGreaterThan(0);
      // Seen in the report: a list in another order that pairs nothing. The swapped rows have the same
      // order in the tree, and rows in the flow are no such list.
      expect(lists).toEqual(web === flow || web === swapped ? [] : [{ path: '0', rows: web.length / 2, paired: 0 }]);
    }
    expect(judged(native)).toEqual([0, []]);
    // A box inside a paired row is still compared.
    const inner = list([
      ['c', 180],
      ['a', 100],
      ['b', 140],
    ]);
    inner[1] = { ...inner[1], rect: [11, 180, 50, 20] };
    expect(judged(inner)).toEqual([1, [{ path: '0', rows: 3, paired: 3 }]]);
  });
});
