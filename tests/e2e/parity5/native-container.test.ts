import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { describe, expect, test } from 'vitest';
import { comparePixelsAttributed, compareTrees, platformMasks, platformRolesFor } from './compare.ts';
import { exactGeometry } from './exact-geometry.ts';
import { comparedInside } from './native-container.ts';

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
// A custom view of 100 × 100 that draws the 20 px at its right edge itself, and holds two panes.
const panes = [node('0/0', [0, 0, 80, 60]), node('0/1', [0, 60, 80, 40]), node('0/1/0', [10, 70, 20, 10])];
const host = node('0', [0, 0, 100, 100], { tag: 'bake-custom', role: 'nativeView', text: 'Folded', lines: 1 });
const native = { scale: 1, document: [100, 100], nodes: [host, ...panes] };
const web = { document: [100, 100], nodes: [node('0', [0, 0, 100, 100]), ...panes] };
const change = (path: string, more: Record<string, unknown>) => ({
  ...native,
  nodes: native.nodes.map((n) => (n.path === path ? { ...n, ...more } : n)),
});
const judge = (tree: typeof native, page = web) => {
  const t = compareTrees(tree, page, { platform: 'android' });
  return [
    ...t.shape.map((s: any) => `${s.kind} ${s.path}`),
    ...t.paint.map((p: any) => `${p.prop} ${p.path}`),
    ...exactGeometry(tree.nodes, page.nodes, platformRolesFor('android')).differences.map(
      (d) => `${d.field} ${d.path}`,
    ),
  ];
};

describe('the elements inside a custom native view', () => {
  test('are compared, and the mask is what the view draws itself', () => {
    expect(judge(native)).toEqual([]);
    expect(platformMasks(native).map((m) => m.rect)).toEqual([
      [80, 60, 20, 40],
      [80, 0, 20, 60],
    ]);
    expect(comparedInside(native.nodes)).toEqual([{ path: '0', nodes: ['0/0', '0/1', '0/1/0'] }]);
  });

  test('planted: a moved, a wrongly coloured and a missing child fail', () => {
    expect(judge(change('0/1/0', { rect: [11, 70, 20, 10] }))).toEqual(['rect.x 0/1/0']);
    expect(judge(change('0/0', { background: '#ff0000ff' }))).toEqual(['background-color 0/0']);
    const without = (path: string) => ({ ...native, nodes: native.nodes.filter((n) => n.path !== path) });
    expect(judge(without('0/1/0'))).toEqual(['missing on native 0/1/0']);
    expect(judge(change('0', { rect: [0, 0, 100, 99] }))).toEqual(['rect.height 0']);
  });

  test('a view without elements stays a leaf that is masked as a whole', () => {
    const leaf = { ...native, nodes: [host, node('0/#0', [0, 0, 9, 9])] };
    expect(platformMasks(leaf).map((m) => m.rect)).toEqual([[0, 0, 100, 100]]);
    expect(judge(leaf)).toEqual([]);
    expect(comparedInside(leaf.nodes)).toEqual([]);
  });
});

test('planted: the last pixel of a child beside the mask is judged, the view itself is not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'parity5-container-'));
  try {
    // One px column of another colour, at x.
    const picture = (name: string, x: number) => {
      const png = new PNG({ width: 100, height: 100 });
      for (let i = 0; i < 10_000; i++) png.data.set(i % 100 === x ? [220, 38, 38, 255] : [255, 255, 255, 255], i * 4);
      writeFileSync(join(dir, name), PNG.sync.write(png));
      return join(dir, name);
    };
    const plain = picture('web.png', -1);
    const differing = (x: number) =>
      comparePixelsAttributed(
        picture('native.png', x),
        plain,
        join(dir, 'diff.png'),
        1,
        native,
        web,
        platformMasks(native),
      ).diffPixels;
    expect([differing(79), differing(80), differing(99)]).toEqual([100, 0, 0]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
