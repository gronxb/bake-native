import { test, expect } from 'vitest';
import { isBallCountSustained, rankBalls, rankBallsCapacity, rankCoinList } from './ranking.ts';
for (const field of ['fps', 'drops25', 'rafPerSec', 'renderedBalls', 'movedBalls']) {
  test('non-finite ' + field + ' is never sustained', () => {
    const row = { fps: 60, drops25: 0, [field]: NaN };
    expect(() => isBallCountSustained(row, 100)).toThrow(new RegExp(field));
    expect(() => rankBalls([row])).toThrow(new RegExp(field));
  });
}
test.each(['fps', 'drops25'])('missing %s is an error even with one row', (field) => {
  const row = { fps: 60, drops25: 0 };
  Reflect.deleteProperty(row, field);
  expect(() => isBallCountSustained(row, 100)).toThrow(new RegExp(field));
  expect(() => rankCoinList([row])).toThrow(new RegExp(field));
});

test('a stalled arm without a frame rate is a result and ranks last', () => {
  const stalled = { id: 'stalled', stalledJs: true, cpuMsPerSec: 1 };
  const jammed = { id: 'jammed', stalledJs: true, fps: 60, drops25: 9, cpuMsPerSec: 2 };
  const smooth = { id: 'smooth', fps: 60, rafPerSec: 60, drops25: 0, cpuMsPerSec: 3 };
  expect(isBallCountSustained(stalled, 100)).toBe(false);
  expect(rankBalls([stalled, jammed, smooth], 60, 100).map((r) => r.id)).toEqual(['smooth', 'jammed', 'stalled']);
  expect(rankBallsCapacity({ 100: [stalled, jammed, smooth] }).map((r) => r.id)).toEqual([
    'smooth',
    'jammed',
    'stalled',
  ]);
});
test('a missing row, or a stalled one with an unreadable frame rate, is an error', () => {
  expect(() => isBallCountSustained(null, 100)).toThrow(/missing benchmark row/i);
  // JSON turns NaN into null, so null is a lost value and not an absent one.
  for (const fps of [NaN, null])
    expect(() => isBallCountSustained({ stalledJs: true, fps, drops25: 0 }, 100)).toThrow(/fps/);
});
