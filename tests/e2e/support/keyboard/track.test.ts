import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseRawFrames } from '../raw-frames.ts';
import { openingProblem } from './motion.ts';
import { film } from './opening-film.ts';
import { cropRawFrames, FRAME_WIDTH, labelCrop, labelPositions } from './track.ts';

const HEIGHT = 240;
const DISTANCE = 150;
// A viewport half as wide as the frames: the label is at (40, 180) and 60 x 12 in the frame.
const VIEWPORT = FRAME_WIDTH / 2;
const label = { x: 20, y: 90, width: 30, height: 6 };
const crop = labelCrop(label, VIEWPORT, DISTANCE / 2);

/** What screenrecord writes for a page that is `up` pixels higher. Null: something covers the label. */
function frame(up: number | null): Buffer {
  const out = Buffer.alloc(20 + FRAME_WIDTH * HEIGHT * 3, 255);
  const fields = [16 + FRAME_WIDTH * HEIGHT * 3, FRAME_WIDTH, HEIGHT, FRAME_WIDTH * 3, 3];
  fields.forEach((n, i) => out.writeUInt32LE(n, i * 4));
  if (up === null) return out;
  for (let y = 0; y < 12; y++)
    for (let x = 0; x < 60; x++) {
      // An uneven pattern, so that no other row of the label looks like this one.
      const at = 20 + ((180 - up + y) * FRAME_WIDTH + 40 + x) * 3;
      if ((x * x + 7 * y * y + 3 * x * y) % 11 < 4) out.fill(20, at, at + 3);
    }
  return out;
}
const track = (positions: readonly (number | null)[]) =>
  labelPositions(cropRawFrames(parseRawFrames(Buffer.concat(positions.map(frame))), crop), crop);
const problem = (positions: readonly number[]) => openingProblem(track(positions) as number[], DISTANCE, 4);

test('reads the position of the label in every frame', () => {
  assert.deepEqual(track([0, 0, 1, 80, 149, 150]), [0, 0, 1, 80, 149, 150]);
  assert.deepEqual(track([0, null, 150]), [0, null, 150]);
});

test('the real movement passes', () => {
  for (const phase of [0.05, 0.5, 1]) assert.equal(problem(film(DISTANCE, 4, phase)), null);
});

test('a jump, a dropped first frame, a way back and a wrong end fail', () => {
  assert.match(problem([0, 0, 150, 150])!, /moves 150 of 150, the curve at most/);
  assert.match(problem(film(DISTANCE, 4, 2))!, /the curve at most/);
  assert.match(problem([0, 100, 90, 150])!, /goes back by 10/);
  assert.match(problem([0, 100, 120])!, /ends at 120/);
});

test('a label outside the frame, or without ink, is an error and not a position', () => {
  const frames = parseRawFrames(frame(0));
  assert.throws(() => cropRawFrames(frames, { ...crop, y: -1 }), /outside the 400x240 frame/);
  assert.throws(() => track([null, 0]), /only 0 dark pixels/);
});
