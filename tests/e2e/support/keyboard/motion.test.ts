import assert from 'node:assert/strict';
import { test } from 'vitest';
import { fewestOpeningFrames, largestOpeningStep, openingProblem, tooFewFrames } from './motion.ts';
import { film } from './opening-film.ts';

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

test('a recording with too few frames says so, also where no step is too large', () => {
  assert.equal(fewestOpeningFrames(150, 4), 6);
  for (const distance of [40, 150, 300])
    for (const phase of [0.05, 0.5, 1]) assert.equal(tooFewFrames(film(distance, 4, phase), distance, 4), null);
  assert.equal(openingProblem([0, 100, 150], 150, 4), null);
  assert.match(tooFewFrames([0, 100, 150], 150, 4)!, /too few frames: 2 show the movement, at least 6/);
});
