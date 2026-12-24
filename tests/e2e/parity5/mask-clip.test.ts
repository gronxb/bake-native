import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PNG } from 'pngjs';
import { afterAll, describe, expect, test } from 'vitest';
import { comparePixelsAttributed, controlShift, platformMasks, textAA } from './compare.ts';
import { clipMask, withoutMargin } from './mask-clip.ts';

const dir = mkdtempSync(join(tmpdir(), 'parity5-mask-clip-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const node = (path: string, tag: string, rect: number[], more: Record<string, unknown> = {}) => ({
  path,
  tag,
  sel: tag,
  rect,
  text: '',
  color: '#000000ff',
  background: '#00000000',
  ...more,
});
// A list of 100 × 50 whose field is scrolled 20 px past its bottom edge, and a text below the list.
const SHOWN = [0, 0, 100, 50];
const FIELD = [10, 40, 80, 30];
const TEXT = [0, 52, 100, 18];
const page = (clip: number[] | undefined) => ({
  document: [100, 100],
  nodes: [
    node('0', 'div', SHOWN),
    node('0/0', 'input', FIELD, clip && { clip }),
    node('1', 'p', TEXT, { text: 'Below' }),
  ],
});
const native = {
  scale: 1,
  document: [100, 100],
  nodes: [
    node('0', 'div', SHOWN, { role: 'scroll' }),
    node('0/0', 'input', FIELD, { role: 'input' }),
    node('1', 'p', TEXT, { role: 'text', text: 'Below' }),
  ],
};
const masksOf = (web?: object) => platformMasks(native, [], 'android', web as any);

/** A white picture of 100 × 100 with black boxes. */
function picture(name: string, ...boxes: number[][]) {
  const png = new PNG({ width: 100, height: 100 });
  png.data.fill(255);
  for (const [x, y, width, height] of boxes)
    for (let row = y; row < y + height; row++)
      for (let column = x; column < x + width; column++) png.data.set([0, 0, 0, 255], (row * 100 + column) * 4);
  writeFileSync(join(dir, name), PNG.sync.write(png));
  return join(dir, name);
}

describe('the mask of a field that a list cuts', () => {
  test('ends where the list does, with no margin on that side', () => {
    expect(masksOf(page(SHOWN))).toEqual([
      { id: 'input 0/0', rect: [10, 40, 80, 10], exact: [false, false, false, true] },
    ]);
    // Uncut in the browser, and a dump alone: the whole field.
    for (const web of [page(undefined), undefined]) expect(masksOf(web)).toEqual([{ id: 'input 0/0', rect: FIELD }]);
  });

  test('is gone when nothing of the field shows', () => {
    expect(masksOf(page([0, 0, 100, 40]))).toEqual([]);
    expect(masksOf(page([0, 0, 0, 0]))).toEqual([]);
  });

  test('planted: a changed row of pixels is judged below the edge of the list, and masked above it', () => {
    const web = page(SHOWN);
    const plain = picture('web.png');
    const differing = (y: number, masks = masksOf(web)) =>
      comparePixelsAttributed(
        picture('native.png', [10, y, 80, 1]),
        plain,
        join(dir, 'diff.png'),
        1,
        native,
        web,
        masks,
      ).diffPixels;
    // Inside the field: masked, also in its margin of 2 px at the top. From the edge at 50 on: judged.
    expect([38, 40, 49].map((y) => differing(y))).toEqual([0, 0, 0]);
    expect([37, 50, 51, 60, 69].map((y) => differing(y))).toEqual([80, 80, 80, 80, 80]);
    // What the whole mask hid.
    expect(differing(60, masksOf())).toBe(0);
  });

  test('planted: a text below the list that the host does not draw has no ink', () => {
    const chromium = picture('text.png', [20, 56, 40, 8]);
    const blank = picture('blank.png');
    const text = (nativePicture: string, web: object) =>
      textAA(nativePicture, chromium, blank, 1, native, web, null, { platform: 'android' }).nodes.find(
        (n: any) => n.path === '1',
      ) as any;
    expect(text(chromium, page(SHOWN)).inkRatio).toBe(1);
    expect(text(blank, page(SHOWN)).inkRatio).toBe(0);
    // With the whole field masked the same text has no glyphs to judge.
    expect(text(blank, page(undefined))).toBeUndefined();
  });

  test('a control of another size than in the browser is cut at the same edge', () => {
    const control = (rect: number[], more = {}) => ({
      document: [100, 100],
      nodes: [node('0', 'div', SHOWN), node('0/0', 'input', rect, { role: 'control', ...more })],
    });
    const wide = [10, 40, 60, 30],
      narrow = [10, 40, 40, 30];
    const shift = controlShift(
      picture('wide.png'),
      control(wide),
      control(narrow, { clip: SHOWN }),
      { ok: true, rects: [{ path: '0/0', platform: true, native: wide, web: narrow }] },
      1,
      join(dir, 'aligned.png'),
    );
    expect(shift?.masks).toEqual([
      { id: 'control (native size) 0/0', rect: [10, 40, 60, 10], exact: [false, false, false, true] },
    ]);
  });
});

test('each side is cut by itself, and a cut side gets the margin back that is added later', () => {
  const mask = { id: 'm', rect: [10, 20, 30, 40] };
  expect(clipMask(mask, [0, 0, 100, 100])).toBe(mask);
  expect(clipMask(mask, [15, 0, 100, 100])).toEqual({
    id: 'm',
    rect: [15, 20, 25, 40],
    exact: [true, false, false, false],
  });
  expect(clipMask(mask, [0, 25, 20, 10])).toEqual({
    id: 'm',
    rect: [10, 25, 10, 10],
    exact: [false, true, true, true],
  });
  expect(withoutMargin(mask, 2)).toBe(mask);
  expect(withoutMargin({ ...mask, exact: [true, false, false, true] }, 2).rect).toEqual([12, 20, 28, 38]);
});
