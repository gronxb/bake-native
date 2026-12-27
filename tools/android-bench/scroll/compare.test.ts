import { expect, test } from 'vitest';
import { assessment, bounds, classify, controlPasses, coverage, plantCalibration, rows } from './compare.mjs';

function block(delta: number, marks = 0) {
  const sample = (value: number) => ({
    ...Object.fromEntries(rows.map((name: string) => [name, value])),
    hits: Object.fromEntries(rows.map((name: string) => [name,
      name === 'sticky ordinary' ? [0, 0, 0] : name === 'sticky slanted' ? [0, 10250, 0] : [150, 150, 1],
    ])),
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
  missing[0].base.hits.frame = [0, 0, 0];
  expect(controlPasses(missing)).toBe(false);
  expect(plantCalibration(block(3)).passes).toBe(false);
  expect(plantCalibration(block(12)).passes).toBe(true);
  expect(plantCalibration(block(12, 7)).passes).toBe(false);
});

test('coverage comes from counters on both sides before reading any timings', () => {
  for (const side of ['base', 'other'] as const) {
    for (const [row, kind] of [['frame', 0], ['main thread', 1], ['frame', 2]] as const) {
      const pairs = block(12, 1);
      const data = pairs[0][side];
      data.hits[row][kind]--;
      Object.defineProperty(data, 'frame', { get: () => { throw new Error('premature time read'); } });
      expect(coverage(pairs)[row].covered).toBe(false);
      expect(controlPasses(pairs)).toBe(false);
      expect(plantCalibration(pairs).passes).toBe(false);
    }
  }
});

test('a phase below its minimum has no verdict even if its only miss was marked', () => {
  const pairs = block(2, 1);
  pairs[0].other.hits.draw = [149, 1000, 1000];
  Object.defineProperty(pairs[0].other, 'draw', { get: () => { throw new Error('uncovered draw'); } });
  const result = assessment(block(0), pairs);
  expect(result.rows.draw.decision).toBe('not covered');
  expect(result.rows.draw.unmarked.decision).toBe('not covered');
  expect(result.rows.draw.all).not.toHaveProperty('median');
  expect(result.rows.frame.decision).toBe('pass');
});

function measuredPlant(frameUs: number[], marks = 0) {
  return block(12, marks).map((p, i) => ({
    ...p,
    base: { ...p.base, frame: frameUs[i] },
    other: { ...p.other, frame: frameUs[i] + 2000 },
  }));
}

test('the fixed charge must be at least 6% of measured A frame work, even with a clear interval', () => {
  const boundary = plantCalibration(measuredPlant(Array(40).fill(200000 / 6)));
  expect(boundary.passes).toBe(true);
  expect(boundary.all.sharePercent).toBeCloseTo(6, 10);
  const small = plantCalibration(measuredPlant(Array(40).fill(40000)));
  expect(small.all).toMatchObject({ medianBaseFrameUs: 40000, sharePercent: 5 });
  expect(small.passes).toBe(false);
});

test('the unmarked A frames must independently clear the calibration floor', () => {
  const plant = measuredPlant([...Array(22).fill(20000), ...Array(18).fill(40000)], 6);
  const result = plantCalibration(plant);
  expect(result.all).toMatchObject({ n: 40, sharePercent: 10 });
  expect(result.unmarked).toMatchObject({ n: 34, sharePercent: 5 });
  expect(result.passes).toBe(false);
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
