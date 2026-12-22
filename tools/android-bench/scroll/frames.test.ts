import { expect, test } from 'vitest';
import { fling, vsyncs } from './frames.mjs';

const frame = (ms: number, flags = 0) => `${flags},${ms * 1e6},${ms * 1e6 + 5},9,`;

test('reads the vsync of every valid frame once', () => {
  const dump = [
    'x',
    'Flags,IntendedVsync,Vsync,Other,',
    frame(32),
    frame(16),
    frame(16),
    frame(48, 1),
    '---PROFILEDATA---',
  ].join('\r\n');
  expect(vsyncs(dump)).toEqual([16e6, 32e6]);
  expect(vsyncs('Flags,FrameTimelineVsyncId,IntendedVsync,Vsync,\n0,77,16000000,5,')).toEqual([16e6]);
});

test('a missed frame is a longer step, and frames outside the fling do not count', () => {
  const step = 1000 / 60;
  const times = Array.from({ length: 60 }, (_, i) => i * step * 1e6).filter((_, i) => i !== 20);
  const frames = fling(times, 100e6);
  expect(frames.every(([at]) => at! >= 0.1 && at! < 0.6)).toBe(true);
  expect(frames.map(([, elapsed]) => Math.round(elapsed! * 60)).filter((n) => n !== 1)).toEqual([2]);
});

test('a list that does not scroll is an error', () => {
  expect(() => fling([1, 2, 3], 0)).toThrow('only 3 frames');
});
