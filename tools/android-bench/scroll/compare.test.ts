import { expect, test } from 'vitest';
import { assessment, bounds, classify, controlPasses, plantPasses, rows } from './compare.mjs';

function block(delta: number, marks = 0) {
  const sample = (value: number) => ({
    ...Object.fromEntries(rows.map((name: string) => [name, value])),
    ran: Object.fromEntries(rows.map((name: string) => [name, name === 'sticky ordinary' ? 0 : 2])),
  });
  return Array.from({ length: 40 }, (_, i) => ({
    index: i + 1, marked: i < marks, base: sample(1000), other: sample(1000 + delta * 10),
  }));
}

test('the interval uses the retained count, including the odd median', () => {
  const numbers = Array.from({ length: 40 }, (_, i) => i + 1);
  expect(bounds(numbers)).toEqual({ n: 40, low: 14, median: 20.5, high: 27 });
  expect(bounds(numbers.slice(0, 35))).toEqual({ n: 35, low: 12, median: 18, high: 24 });
  expect(bounds(numbers.slice(0, 34))).toEqual({ n: 34, low: 11, median: 17.5, high: 24 });
  expect(() => bounds(numbers.slice(0, 33))).toThrow();
});

test('three is inclusive only at the upper end, regardless of the median', () => {
  expect(classify({ low: 2, high: 3 })).toBe('pass');
  expect(classify({ low: 3, high: 4 })).toBe('cannot answer');
  expect(classify({ low: 2, high: 3.01 })).toBe('cannot answer');
  expect(classify({ low: 3.01, high: 4 })).toBe('over');
});

test('controls reject drift, spread, missing coverage and an insensitive plant', () => {
  expect(controlPasses(block(-1, 6))).toBe(true);
  expect(controlPasses(block(1.1))).toBe(false);
  const wide = [...block(-2).slice(0, 20), ...block(2).slice(20)];
  expect(controlPasses(wide)).toBe(false);
  const missing = block(0);
  missing[0].base.ran.frame = 0;
  expect(controlPasses(missing)).toBe(false);
  expect(plantPasses(block(3))).toBe(false);
  expect(plantPasses(block(12))).toBe(true);
  expect(plantPasses(block(12, 7))).toBe(false);
});

test('six marks are allowed, seven are not, and missing or duplicated pairs cannot count', () => {
  expect(assessment(block(0), block(3, 6)).decision).toBe('pass');
  expect(assessment(block(0), block(3, 7)).decision).toBe('cannot answer');
  expect(controlPasses(block(0, 7))).toBe(false);
  expect(assessment(block(0), block(4)).decision).toBe('over');
  expect(() => assessment(block(0), block(0).slice(1))).toThrow();
  expect(() => assessment(block(0), block(0).fill(block(0)[0]))).toThrow();
});

test('removing machine-marked pairs must not change the verdict', () => {
  const change = block(4, 6);
  for (let i = 6; i < 17; i++) change[i].other = block(2)[0].other;
  const out = assessment(block(0), change);
  expect(out.rows.frame.all.decision).toBe('over');
  expect(out.rows.frame.unmarked.decision).toBe('cannot answer');
  expect(out.decision).toBe('cannot answer');
  expect(out.disagreement).toBe(true);
  expect(assessment(block(0), block(2, 6)).disagreement).toBe(false);
  expect(out.rows['sticky ordinary'].decision).toBe('not covered');
});
