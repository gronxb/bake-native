import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { RawFrame } from '../raw-frames.ts';
import { openingProblem } from './motion.ts';
import { film } from './opening-film.ts';
import { describePace, frameTimes, notMeasured } from './pace.ts';

const frame = (end: number): RawFrame => ({ width: 1, height: 1, stride: 3, data: Buffer.alloc(3), end });

test('a frame came when the file first held all of it', () => {
  const log = '100.000000 10\n100.020000 25\n100.040000 40\n';
  const times = frameTimes([frame(10), frame(20), frame(30), frame(50)], log);
  assert.deepEqual(
    times.map((ms) => Math.round(ms - 100_000)),
    [0, 20, 40, 40],
  );
  assert.throws(() => frameTimes([frame(10)], ' 10\n'), /no time for frame 0/);
});

test('says the rate, the largest gap and the wait before the first moved frame', () => {
  assert.equal(
    describePace([0, 0, 90, 120, 140, 150, 150], [0, 100, 120, 140, 240, 260, 900]),
    '4 frames during the movement in 140 ms (21 per second), largest gap 100 ms, the first 20 ms after the frame before it',
  );
  // A jump: one moved frame, with a frame right before it.
  assert.match(describePace([0, 0, 150], [0, 100, 116]), /^1 frames .* the first 16 ms after/);
  assert.equal(describePace([0, 0], [0, 10]), '2 frames, none of them moved');
});

/** The times of a film with `rate` frames per second. The page rests for a second before and after the movement. */
const timesAt = (samples: readonly number[], rate: number) =>
  samples.map((_, i) => (i > 1 ? 1000 : 0) + (i * 1000) / rate + (i === samples.length - 1 ? 1000 : 0));

test('a real movement copied at under 20 frames per second is not measured, though its steps look like a jump', () => {
  for (const phase of [0.3, 1, 4]) {
    const slow = film(150, 4, phase, 4); // 15 per second
    assert.match(notMeasured(slow, timesAt(slow, 15))!, /^not measured/);
    const enough = film(150, 4, phase, 3);
    assert.equal(notMeasured(enough, timesAt(enough, 20)), null);
  }
  assert.match(openingProblem(film(150, 4, 4, 4), 150, 4)!, /the curve at most/);
});

test('a jump is a jump: one moved frame at any pace, and more of them at a good pace', () => {
  for (const rate of [2, 14, 60]) assert.equal(notMeasured([0, 0, 150, 150], timesAt([0, 0, 150, 150], rate)), null);
  assert.equal(notMeasured([0, 0, 120, 150, 150], timesAt([0, 0, 120, 150, 150], 60)), null);
  assert.equal(notMeasured([0, 0, 0], [0, 900, 1800]), null);
});
