import { describe, expect, test } from 'vitest';
import { compareTrees } from './compare.ts';
import { withoutRowsOutside } from './list-window.ts';

const node = (path: string, rect: number[], more: Record<string, unknown> = {}) => ({
  path,
  tag: 'bake-container',
  rect,
  text: '',
  fontSize: 12,
  fontWeight: 400,
  color: '#000000ff',
  background: '#00000000',
  lines: null,
  ...more,
});
// A list from y 100 to the screen's edge at 300, with rows of 40 px from `top`, each with a text.
const row = (i: number, top: number) => [
  node(`0/${i}`, [0, top + i * 40, 200, 40]),
  node(`0/${i}/0`, [0, top + i * 40, 50, 20], { tag: 'bake-text', role: 'text', text: `Row ${i}`, lines: 1 }),
];
const tree = (count: number, { top = 100, list = 'div', height = 200 } = {}) => ({
  viewport: [200, 300],
  document: [200, 300],
  nodes: [
    node('0', [0, 100, 200, height], { tag: list }),
    ...Array.from({ length: count }, (_, i) => row(i, top)).flat(),
  ],
});
const onWeb = (t: ReturnType<typeof tree>) => ({
  ...t,
  nodes: t.nodes.map((n) => ({ ...n, tag: n.tag === 'bake-text' ? 'span' : 'div' })),
});
const judge = (native: ReturnType<typeof tree>, web: ReturnType<typeof tree>) => {
  const { nodes, lists } = withoutRowsOutside(native, web);
  const { shape } = compareTrees(native, { ...web, nodes }, { platform: 'android' });
  return { lists, shape: shape.map((s: any) => `${s.kind} ${s.path}`) };
};

describe('rows of a virtualized list that only Chromium has', () => {
  test('are not compared when they do not touch the visible part, and are counted', () => {
    // Five rows fill the list exactly; the sixth starts at its edge and shows nothing.
    expect(judge(tree(5), onWeb(tree(8)))).toEqual({ lists: [{ path: '0', outside: 3 }], shape: [] });
    expect(judge(tree(5), onWeb(tree(5)))).toEqual({ lists: [], shape: [] });
    // The list runs out of the screen: what is below the edge is not visible either.
    expect(judge(tree(5, { height: 400 }), onWeb(tree(8, { height: 400 }))).shape).toEqual([]);
  });

  test('planted: a missing visible row, also with 1 px on screen, fails', () => {
    expect(judge(tree(4), onWeb(tree(8)))).toEqual({
      lists: [{ path: '0', outside: 3 }],
      shape: ['missing on native 0/4'],
    });
    // One px higher, the sixth row shows its first px.
    expect(judge(tree(5, { top: 99 }), onWeb(tree(8, { top: 99 })))).toEqual({
      lists: [{ path: '0', outside: 2 }],
      shape: ['missing on native 0/5'],
    });
    // A child that reaches out of its row into the visible part.
    const reaching = onWeb(tree(6));
    reaching.nodes.at(-1)!.rect = [0, 299, 50, 20];
    expect(judge(tree(5), reaching).shape).toEqual(['missing on native 0/5']);
  });

  test('planted: a missing text in a row that native has, and a row that only native has, fail', () => {
    const native = tree(8);
    native.nodes = native.nodes.filter((n) => n.path !== '0/7/0');
    expect(judge(native, onWeb(tree(8)))).toEqual({ lists: [], shape: ['missing on native 0/7/0'] });
    expect(judge(tree(6), onWeb(tree(5))).shape).toEqual(['extra on native 0/5']);
  });

  test('planted: the same children in a box that is no list fail', () => {
    expect(judge(tree(5, { list: 'bake-container' }), onWeb(tree(6)))).toEqual({
      lists: [],
      shape: ['missing on native 0/5'],
    });
  });

  test('without the size of the screen on both sides nothing is left out', () => {
    const { viewport: _, ...web } = onWeb(tree(8));
    expect(withoutRowsOutside(tree(5), web).lists).toEqual([]);
  });
});
