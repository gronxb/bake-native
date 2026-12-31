import { describe, expect, test } from 'vitest';
import { judgeStoredBoxes } from './stored-cell.ts';

const paint = { color: '#000000ff', background: '#00000000', fontSize: 14, fontWeight: 400, font: 'Bake Parity Sans' };
const box = {
  ...paint,
  tag: 'bake-container',
  role: 'box',
  text: '',
  lines: null,
  paints: [],
  clips: false,
  opacity: 1,
};
const text = { ...paint, tag: 'bake-text', role: 'text', text: '', lines: 2, paints: ['text'] };
const outer = { ...box, path: '0', rect: [10, 20, 300, 50] };
const extra = { ...outer, path: '0/0' };
const paragraph = { ...text, path: '0/0/0', rect: [10, 20, 300, 42] };
const code = { ...text, path: '0/0/0/0', rect: [40, 20, 68, 21], text: '/approval', lines: 1 };
const native = [outer, extra, paragraph, code];

const element = {
  ...paint,
  font: undefined,
  fonts: ['Bake Parity Sans'],
  text: '',
  lines: null as number | null,
  paints: [] as string[],
};
const web = [
  { ...element, path: '0', tag: 'article', rect: [10, 20, 300, 50] },
  { ...element, path: '0/0', tag: 'p', rect: [10, 20, 300, 42], lines: 2, paints: ['text'] },
  { ...element, path: '0/0/0', tag: 'code', rect: [40, 20, 68, 21], text: '/approval', lines: 1, paints: ['text'] },
];

const wrong = (nodes: object[], page: object[] = web) => {
  const { tr, geometry } = judgeStoredBoxes({ nodes }, { nodes: page }, { scale: 1, platform: 'macos' });
  return [
    ...tr.shape.map((x: any) => `${x.path} ${x.kind}`),
    ...tr.rects.map((x: any) => `${x.path} rect`),
    ...tr.paint.map((x: any) => `${x.path} ${x.prop}`),
    ...tr.fonts.map((x: any) => `${x.path} font`),
    ...geometry.differences.map((d) => `${d.path} ${d.field}`),
  ];
};
/** The page with one node changed. */
const but = (path: string, change: object) => native.map((n) => (n.path === path ? { ...n, ...change } : n));

test('the Markdown view on the desktop is the <article> of the web', () => {
  expect(wrong(native)).toEqual([]);
});

describe('what stays compared', () => {
  test.each([
    ['the width of the code', '0/0/0/0', { rect: [40, 20, 342, 21] }, '0/0/0 rect.width'],
    ['the width of the paragraph', '0/0/0', { rect: [10, 20, 290, 42] }, '0/0 rect.width'],
    ['the lines', '0/0/0', { lines: 3 }, '0/0 line count'],
    ['the colour', '0/0/0/0', { color: '#ff0000ff' }, '0/0/0 color'],
    ['the font size', '0/0/0/0', { fontSize: 15 }, '0/0/0 font-size'],
    ['the font', '0/0/0/0', { font: 'Courier' }, '0/0/0 font'],
  ])('%s', (_, path, change, fault) => {
    expect(wrong(but(path, change))).toContain(fault);
  });
});

describe('a box that does more than hold the blocks is a different element', () => {
  test.each([
    ['one pixel lower', { rect: [10, 20, 300, 49] }],
    ['a background', { background: '#ff0000ff', paints: ['background'] }],
    ['overflow: hidden', { clips: true }],
    ['an opacity', { opacity: 0.5 }],
    ['a transform', { transformed: true }],
    ['a dump that does not say whether it clips', { clips: undefined }],
    ['a dump that does not say its opacity', { opacity: undefined }],
  ])('%s', (_, change) => {
    expect(wrong(but('0/0', change))).toContain('0/0 different element');
  });
  test('a second child of the <article>', () => {
    const second = { ...paragraph, path: '0/1' };
    expect(wrong([...native, second])).toEqual(
      expect.arrayContaining(['0/0 different element', '0/1 extra on native']),
    );
  });
  test('the text beside the box and not in it', () => {
    const beside = [outer, extra, { ...paragraph, path: '0/1' }, { ...code, path: '0/1/0' }];
    expect(wrong(beside)).toEqual(expect.arrayContaining(['0/0 different element', '0/1 extra on native']));
  });
  test('text of the <article> itself, beside the box', () => {
    expect(wrong([...native, { ...text, tag: '#text', path: '0/#0', rect: [10, 62, 20, 8] }])).toContain(
      '0/0 different element',
    );
  });
  test('a second box in the box', () => {
    const deeper = native.map((n) => (n.path.startsWith('0/0/0') ? { ...n, path: n.path.replace('0/0', '0/0/0') } : n));
    expect(wrong([...deeper, { ...extra, path: '0/0/0' }])).toContain('0/0 different element');
  });
});

test('outside an <article> nothing is excused', () => {
  const page = web.map((n) => (n.tag === 'article' ? { ...n, tag: 'div' } : n));
  expect(wrong(native, page)).toContain('0/0 different element');
  const [, , ...inside] = native;
  const up = inside.map((n) => ({ ...n, path: n.path.replace('0/0', '0') }));
  expect(wrong([outer, ...up], page)).toEqual(
    expect.arrayContaining(['0/0 different element', '0/0/0 different element']),
  );
});
