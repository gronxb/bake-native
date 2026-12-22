import { expect, test } from 'vitest';
import { aggregateBallTrials, type BallTrial, everyOrNone, median } from './trials.ts';

const trial: BallTrial = {
  id: 'arm',
  name: 'Arm',
  shortName: 'Arm',
  fps: 60,
  rafPerSec: 60,
  renderedBalls: 100,
  movedBalls: 100,
  p50Ms: 16,
  p95Ms: 17,
  p99Ms: 18,
  drops25: 0,
  cpuMsPerSec: 100,
  memEndMb: 30,
  sustained: true,
};
const without = (field: keyof BallTrial, more: Partial<BallTrial> = {}) => {
  const { [field]: _, ...rest } = { ...trial, ...more };
  return rest as BallTrial;
};
const aggregate = (...trials: BallTrial[]) => aggregateBallTrials(trials, 100, 60, 2);

test('a metric is present in every trial or in none', () => {
  expect(everyOrNone([1, 0], 'x')).toEqual([1, 0]);
  expect(everyOrNone([undefined, undefined], 'x')).toEqual([]);
  expect(() => everyOrNone([1, undefined, 3], 'Arm drops16')).toThrow('Arm drops16 is missing in 1 of 3 trials');
});
test.each(['rafPerSec', 'renderedBalls', 'movedBalls'] as const)('%s that one trial lost is an error', (field) => {
  expect(() => aggregate(trial, without(field), trial)).toThrow(new RegExp('Arm \\(100 balls\\) ' + field));
  // The lost value sits in the minority trial, which the medians do not use.
  expect(() => aggregate(trial, without(field, { sustained: false }), trial)).toThrow(new RegExp(field));
  expect(aggregate(without(field), without(field))).not.toHaveProperty(field);
});
test('a stalled trial counts as rate 0 and is not dropped', () => {
  const stalled = without('rafPerSec', { stalledJs: true, sustained: false });
  const slow = { ...trial, rafPerSec: 40, sustained: false };
  expect(aggregate(stalled, slow)).toMatchObject({ rafPerSec: 20, sustained: false });
  const all = aggregate(stalled, stalled);
  expect(all).toMatchObject({ stalledJs: true, sustained: false });
  expect(all).not.toHaveProperty('rafPerSec');
});
test('the majority verdict stays when the medians pass', () => {
  const failed = { ...trial, sustained: false };
  expect(aggregate(failed, trial, failed).sustained).toBe(false);
  expect(aggregate(trial, failed, trial).sustained).toBe(true);
});
test('no values have no median', () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(() => median([])).toThrow('median of no values');
});
