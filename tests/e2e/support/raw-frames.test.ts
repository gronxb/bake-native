import assert from 'node:assert/strict';
import { test } from 'vitest';
import { parseRawFrames } from './raw-frames.ts';

function record(width: number, height: number, value: number): Buffer {
  const header = Buffer.alloc(20);
  [16 + width * height * 3, width, height, width * 3, 3].forEach((n, i) => header.writeUInt32LE(n, i * 4));
  return Buffer.concat([header, Buffer.alloc(width * height * 3, value)]);
}
const values = (buf: Buffer) => parseRawFrames(buf).map((frame) => frame.data[0]);

test('reads every whole frame and leaves out a cut one', () => {
  const stream = Buffer.concat([record(4, 2, 1), record(4, 2, 2), record(4, 2, 3)]);
  assert.deepEqual(values(stream), [1, 2, 3]);
  assert.deepEqual(values(stream.subarray(0, -1)), [1, 2]);
  assert.equal(parseRawFrames(stream)[1].end, 2 * (20 + 24));
});

test('skips a warning line before the first frame', () => {
  assert.deepEqual(values(Buffer.concat([Buffer.from('WARNING: driver\n'), record(4, 2, 7)])), [7]);
});

test('a line feed inside the first header is not a warning line', () => {
  // The length is 0x0a30: a printable byte, then a line feed.
  assert.deepEqual([...record(4, 216, 5).subarray(0, 2)], [0x30, 0x0a]);
  assert.deepEqual(values(record(4, 216, 5)), [5]);
});

test('no frame in an empty stream or in text', () => {
  assert.deepEqual(values(Buffer.alloc(0)), []);
  assert.deepEqual(values(Buffer.from('Encoder failed (err=-38)\n')), []);
});
