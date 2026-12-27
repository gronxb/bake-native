import { expect, test } from 'vitest';
import { BOX, FONT, PARAGRAPH, ROWS, rowsOf, type TextKind } from './rows.ts';

const KINDS = Object.keys(ROWS) as TextKind[];

test('no word of a page is there twice', () => {
  for (const kind of KINDS) {
    const words = rowsOf(kind).flatMap(({ text }) => text.split(' '));
    expect(new Set(words).size, kind).toBe(words.length);
  }
});

test('each page has its texts, and a paragraph has 120 words of its script', () => {
  for (const kind of KINDS) expect(rowsOf(kind)).toHaveLength(ROWS[kind]);
  for (const [kind, script] of [
    ['arabic', /^\p{Script=Arabic}+$/u],
    ['korean', /^\p{Script=Hangul}+$/u],
  ] as const)
    for (const { text } of rowsOf(kind)) {
      expect(text.split(' ')).toHaveLength(PARAGRAPH);
      for (const word of text.split(' ')) expect(word).toMatch(script);
    }
});

test('no word is wider than its box: the change is the cost of looking, not of other lines', () => {
  // 1 em for each character: only wide signs reach it, and none is here.
  for (const kind of KINDS.filter((kind) => kind !== 'price'))
    for (const { text } of rowsOf(kind))
      for (const word of text.split(' ')) expect(word.length * FONT).toBeLessThan(BOX);
});

test('a price is written as in CoinList', () => {
  const texts = rowsOf('price').map(({ text }) => text);
  expect([texts[0], texts.at(-1)]).toEqual(['$1,000.00', '$8,122.87']);
  for (const text of texts) expect(text).toMatch(/^\$\d,\d{3}\.\d\d$/);
});
