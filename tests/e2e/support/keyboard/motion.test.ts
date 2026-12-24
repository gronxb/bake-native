import assert from 'node:assert/strict';
import { test } from 'vitest';
import { largestOpeningStep, openingProblem } from './motion.ts';

// The curve on its own terms: x(t) and y(t) of the cubic Bézier (0, 1.1), (0, 1), solved by halving.
function bezier(x: number): number {
  let [low, high] = [0, 1];
  for (let i = 0; i < 50; i++) {
    const t = (low + high) / 2;
    if (t ** 3 < x) low = t;
    else high = t;
  }
  const t = low;
  return Math.min(1, 3.3 * (1 - t) * (1 - t) * t + 3 * (1 - t) * t * t + t * t * t);
}
/** Positions of an opening of `distance`, one frame every `every` 60 Hz frames, first at `phase` of a frame. */
function film(distance: number, scale: number, phase = 1, every = 1): number[] {
  const at = [0, 0];
  for (let n = phase; at.length < 3 || at.at(-1)! < distance; n += every)
    at.push(n / 60 >= 0.16 * scale ? distance : Math.round(distance * bezier((n / 60) * (1 / (0.16 * scale)))));
  return [...at, distance, distance];
}

test('the first frame of the opening curve is the largest step', () => {
  assert.equal(largestOpeningStep(1).toFixed(2), '0.89');
  assert.equal(largestOpeningStep(4).toFixed(2), '0.70');
});

test('every phase of the real movement passes', () => {
  for (const scale of [1, 4])
    for (const distance of [40, 150, 300])
      for (const phase of [0.05, 0.3, 0.5, 0.8, 1])
        assert.equal(openingProblem(film(distance, scale, phase), distance, scale), null);
});

test('a dropped first frame fails', () => {
  for (const scale of [1, 4]) assert.match(openingProblem(film(150, scale, 2), 150, scale)!, /the curve at most/);
});

test('a jump, a way back, a wrong end and a late move fail', () => {
  assert.match(openingProblem([0, 0, 150, 150], 150, 1)!, /moves 150 of 150/);
  assert.match(openingProblem([0, 100, 90, 150], 150, 1)!, /goes back by 10/);
  assert.match(openingProblem([0, 100, 120], 150, 1)!, /ends at 120/);
  assert.match(openingProblem([0, 0, 0], 150, 1)!, /does not move/);
  assert.match(openingProblem([0, 130, ...Array(20).fill(145), 150], 150, 1)!, /after the keyboard's movement/);
});
