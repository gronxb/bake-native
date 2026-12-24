import { describe, expect, test } from 'vitest';
import { compareTrees } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { cutTo, shownPage, withUnseenBoxes } from './page-view.ts';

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
      { nodes: [node('0', [0, 0, 100, 20], { role: 'input', field: field(), placeholderColor: color })] },
      { nodes: [node('0', [0, 0, 100, 20], { tag: 'div', field: field('#757575ff') })] },
    );
  const wrong = (color: string) => compare(color).paint.map((p: any) => p.prop);
  expect(wrong('#757575ff')).toEqual([]);
  // No value in the dump: reported by name, not counted as equal.
  expect([compare().placeholdersNotCompared, compare('#757575ff').placeholdersNotCompared]).toEqual([['0'], []]);
  expect(wrong('#99a1b3ff')).toEqual(['placeholder color']);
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
