import assert from 'node:assert/strict';
import { test } from 'vitest';
import type { RawFrame } from '../raw-frames.ts';
import { describePace, frameTimes } from './pace.ts';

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
