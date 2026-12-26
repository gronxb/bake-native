import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import {
  BOX,
  FONT,
  ROW_HEIGHT,
  REMOUNT,
  ROWS,
  UPDATE,
  isKorean,
  keptText,
  nameOf,
  pairOf,
  piecesOf,
  remountedText,
  rowsOf,
  updatedText,
  type TextKind,
} from './rows.ts';

const KINDS: TextKind[] = ['wrapped', 'fits', 'address'];
/** Widths in em, near those of San Francisco and Roboto. Not measured: the pictures of the first pair show the real lines. */
const EM: Record<string, number> = {
  m: 0.86,
  k: 0.52,
  s: 0.5,
  v: 0.5,
  z: 0.5,
  ' ': 0.25,
  '.': 0.27,
  '/': 0.35,
  R: 0.64,
};
const HANGUL_EM = 0.92;
const width = (text: string, scale = 1) => [...text].reduce((sum, c) => sum + (EM[c] ?? (c >= '가' ? HANGUL_EM : 0.56)), 0) * FONT * scale;

function lines(text: string, scale: number, box = BOX) {
  let count = 1;
  let x = 0;
  for (const word of text.split(' ')) {
    const next = x ? x + width(` ${word}`, scale) : width(word, scale);
    if (next > box && x) {
      count++;
      x = width(word, scale);
    } else x = next;
  }
  return count;
}

test('1,000 wrapped rows, and 1,000 cut rows in two halves', () => {
  expect(ROWS.wrapped).toBe(1000);
  expect(ROWS.fits).toBe(500);
  expect(ROWS.address).toBe(500);
  for (const kind of KINDS) expect(rowsOf(kind)).toHaveLength(ROWS[kind]);
});

test('no word of a page is there twice, so no measured size is used again', () => {
  for (const kind of KINDS) {
    const words = rowsOf(kind).flatMap(({ text }) => text.split(/[ ,./]/).filter((word) => word !== 'com'));
    expect(new Set(words).size).toBe(words.length);
  }
});

test('no word comes twice on the update page, in the first texts and all updates', () => {
  const words = Array.from({ length: UPDATE.times + 1 }, (_, time) =>
    Array.from({ length: UPDATE.rows }, (_, row) => updatedText(time, row)),
  )
    .flat()
    .flatMap((text) => text.split(' '));
  expect(new Set(words).size).toBe(words.length);
});

test('the other update changes only the digits of the name, and no text comes twice', () => {
  const texts = Array.from({ length: UPDATE.times + 1 }, (_, time) =>
    Array.from({ length: UPDATE.rows }, (_, row) => keptText(time, row)),
  );
  expect(texts[0]).toEqual(
    rowsOf('wrapped')
      .slice(0, UPDATE.rows)
      .map(({ text }) => text),
  );
  expect(new Set(texts.flat()).size).toBe(UPDATE.rows * (UPDATE.times + 1));
  for (const at of texts) {
    at.forEach((text, row) => {
      expect(text).toMatch(/^R\d{4} /);
      expect(text.slice(5)).toBe(texts[0]![row]!.slice(5));
    });
  }
});

test('no word comes twice on a remount page, and all rows fit in a root of 380 x 720 px', () => {
  for (const kind of ['label', 'wrapped'] as const) {
    const { rows, box, height } = REMOUNT[kind];
    const texts = Array.from({ length: (UPDATE.times * REMOUNT.blocks + 1) * rows }, (_, i) =>
      remountedText(kind, Math.floor(i / rows), i % rows),
    );
    const words = texts.flatMap((text) => text.split(' '));
    expect(new Set(words).size).toBe(words.length);
    expect(box * 2).toBeLessThan(380);
    expect((rows / 2) * height).toBeLessThan(720);
    const scale = REMOUNT.font / FONT;
    const counts = new Set(texts.flatMap((text) => [0.95, 1, 1.05].map((wider) => lines(text, scale * wider, box))));
    if (kind === 'label') expect([...counts]).toEqual([1]);
    else expect([...counts].every((count) => count >= 2 && count * REMOUNT.lineHeight <= height)).toBe(true);
  }
});

test('180 remounts are 18,100 labels and 4,344 wrapped texts, and none comes twice', () => {
  expect(UPDATE.times * REMOUNT.blocks).toBe(180);
  for (const [kind, count] of [
    ['label', 18_100],
    ['wrapped', 4344],
  ] as const) {
    const { rows } = REMOUNT[kind];
    const texts = Array.from({ length: 181 * rows }, (_, i) => remountedText(kind, Math.floor(i / rows), i % rows));
    expect(new Set(texts).size).toBe(count);
  }
});

test('the lists of the page have the row heights of their texts', () => {
  const page = readFileSync(new URL('./App.tsrx', import.meta.url), 'utf8');
  const heights = [...page.matchAll(/itemHeight=\{(\d+)\}/g)].map(([, height]) => Number(height));
  expect(heights).toEqual([ROW_HEIGHT.wrapped, ROW_HEIGHT.fits]);
  expect(ROW_HEIGHT.address).toBe(ROW_HEIGHT.fits);
});

test('the kinds in pieces have the texts of wrapped, and no piece is empty', () => {
  for (const kind of ['pieces', 'styles', 'clamped'] as const) {
    expect(rowsOf(kind)).toEqual(rowsOf('wrapped'));
    expect([ROWS[kind], ROW_HEIGHT[kind]]).toEqual([ROWS.wrapped, ROW_HEIGHT.wrapped]);
  }
  for (const { text } of rowsOf('pieces')) {
    const [first, second] = piecesOf(text);
    expect(first + second).toBe(text);
    expect(first.split(' ')).toHaveLength(3);
    expect(second).toMatch(/^ \w/);
  }
});

test('the color changes between two other letters in each text of the kerned pages, in Latin and in Korean', () => {
  const all = Array.from({ length: (UPDATE.times + 1) * UPDATE.rows }, (_, row) => row);
  for (const kind of ['kerned', 'repeated'] as const) {
    expect(rowsOf(kind)).toHaveLength(1000);
    const seams = all.map((row) => {
      const text = updatedText(Math.floor(row / UPDATE.rows), row % UPDATE.rows, kind);
      const [first, second] = piecesOf(text, kind);
      expect(first + second).toBe(text);
      expect(first.at(-1)! + second[0]).toBe(pairOf(kind, row));
      expect(/[가-힣]$/.test(first) && /^[가-힣]/.test(second)).toBe(isKorean(row));
      return pairOf(kind, row);
    });
    // The core keeps 512 pairs: `kerned` finds none of its pairs there, `repeated` all but the first eight.
    expect(new Set(seams).size).toBe(kind === 'kerned' ? all.length : 8);
    const words = all
      .flatMap((row) => updatedText(Math.floor(row / UPDATE.rows), row % UPDATE.rows, kind).split(' '))
      .filter((word) => !/[가-힣]/.test(word));
    expect(new Set(words).size).toBe(words.length);
  }
});

test('the kerned texts have 2 to 4 lines too, and no word wider than the box', () => {
  for (const kind of ['kerned', 'repeated'] as const)
    for (const scale of [0.95, 1, 1.05]) {
      const texts = Array.from({ length: 6100 }, (_, row) => updatedText(0, row, kind));
      expect([...new Set(texts.map((text) => lines(text, scale)))].toSorted()).toEqual([2, 3, 4]);
      for (const text of texts) for (const word of text.split(' ')) expect(width(word, scale)).toBeLessThan(BOX);
    }
});

test('the page of a list fits in its root with the margin of body, so a swipe moves the list', () => {
  const page = readFileSync(new URL('./App.tsrx', import.meta.url), 'utf8');
  const share = Number(/\.page \{[^}]*height: (\d+)vh;/.exec(page)?.[1]) / 100;
  const swipes = 0.75; // the lowest point of the finger in ../../gate/android/frames.mjs
  for (const root of [600, 850, 1000]) expect(8 + share * root + 8).toBeLessThan(root);
  expect(share).toBeGreaterThan(swipes);
});

test('each row starts with its name', () => {
  for (const kind of KINDS) for (const { id, text } of rowsOf(kind)) expect(text.split(/[ ,]/)[0]).toBe(nameOf(id));
});

test('every wrapped row has 2 to 4 lines, with fonts 5 % narrower and wider too, and all three numbers occur', () => {
  for (const scale of [0.95, 1, 1.05]) {
    const counts = new Set(rowsOf('wrapped').map(({ text }) => lines(text, scale)));
    expect([...counts].toSorted()).toEqual([2, 3, 4]);
  }
  expect(ROW_HEIGHT.wrapped).toBeGreaterThanOrEqual(4 * 20);
});

test('the words of wrapped and fits are narrower than the box, and the addresses wider', () => {
  for (const kind of ['wrapped', 'fits'] as const)
    // 1 em for each letter: no font of these pages has a wider one.
    for (const { text } of rowsOf(kind))
      for (const word of text.split(' ')) expect(word.length * FONT).toBeLessThan(BOX);
  for (const { text } of rowsOf('fits')) expect(width(text, 0.9)).toBeGreaterThan(BOX);
  for (const { text } of rowsOf('address')) {
    expect(text).not.toContain(' ');
    expect(width(text, 0.9)).toBeGreaterThan(BOX);
  }
});
