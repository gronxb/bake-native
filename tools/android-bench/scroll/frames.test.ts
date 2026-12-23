import { expect, test } from 'vitest';
import { fling, isStill, observe, rows, vsyncs } from './frames.mjs';

const MS = 1e6;
const STEP = 1e9 / 60;
const HEADER = 'Flags,IntendedVsync,Vsync,Other,';
const frame = (ns: number, flags = 0) => `${flags},${Math.round(ns)},${Math.round(ns) + 5},9,`;
const every = (from: number, to: number) =>
  Array.from({ length: Math.ceil((to - from) / STEP) }, (_, i) => from + i * STEP);

test('reads the vsync of every frame once, also of one with a flag', () => {
  const dump = ['x', HEADER, frame(32), frame(16), frame(16), frame(48, 1), '---PROFILEDATA---'].join('\r\n');
  expect(vsyncs(dump)).toEqual([16, 32, 48]);
  expect(vsyncs('Flags,FrameTimelineVsyncId,IntendedVsync,Vsync,\n0,77,16000000,5,')).toEqual([16e6]);
});

test('still is 300 ms without a frame', () => {
  expect(isStill([1000 * MS], 1299 * MS)).toBe(false);
  expect(isStill([1000 * MS], 1300 * MS)).toBe(true);
  expect(isStill([], 5000 * MS)).toBe(true);
  expect(() => isStill([9000 * MS], 1000 * MS)).toThrow('different clocks');
});

test('a missed frame is a longer step, wherever it is', () => {
  const lift = 100 * MS;
  const times = every(0, 1000 * MS);
  const longer = (list: number[]) =>
    fling(list, lift)
      .map(([, elapsed]) => Math.round(elapsed! * 60))
      .filter((n) => n !== 1);
  expect(longer(times)).toEqual([]);
  expect(longer(times.filter((_, i) => i !== 20))).toEqual([2]);
  // Around the lift (6 frames missing), and around the end of the measured time (10 missing).
  expect(longer(times.filter((t) => t < 90 * MS || t > 190 * MS))).toEqual([7]);
  expect(longer(times.filter((t) => t < 550 * MS || t > 700 * MS))).toEqual([11]);
});

test('a list that stops at the lift makes the observation invalid', () => {
  expect(() => fling(every(0, 100 * MS), 100 * MS)).toThrow('0 frames');
  expect(() => fling(every(0, 400 * MS), 100 * MS)).toThrow('did not move on');
});

/** A phone with a list: a swipe that comes while the list moves only stops it, as on the device. */
function phone({ momentum = 2500, prices = false, dead = -1 } = {}) {
  let now = 50_000 * MS;
  let drawn: number[] = [];
  let until = 0;
  let count = 0;
  const run = (ms: number) => {
    const to = now + ms * MS;
    for (let t = Math.ceil(now / STEP) * STEP; t < to; t += STEP) if (prices || t < until) drawn.push(t);
    now = to;
  };
  const shell = (command: string) => {
    if (command.startsWith('input swipe')) {
      const moving = now < until;
      until = now + 60 * MS;
      run(60);
      until = moving || count++ === dead ? 0 : now + momentum * MS;
      run(20);
      return `${now / 1e9} 1.0\n`;
    }
    const before = now;
    run(40);
    drawn = drawn.slice(-120);
    return `${before / 1e9} 1.0\n${HEADER}\n${drawn.map((t) => frame(t)).join('\n')}\n`;
  };
  return { shell, sleep: async (ms: number) => run(ms) };
}

test('waits for the momentum of the swipe before, however long it takes', async () => {
  for (const momentum of [900, 2500, 6000]) {
    const { shell, sleep } = phone({ momentum });
    const frames = rows(await observe(shell, sleep, 1080, 2400));
    expect(frames.length).toBeGreaterThan(8 * 29);
    expect(frames.every(([, elapsed]) => Math.round(elapsed! * 60) === 1)).toBe(true);
  }
});

test('one swipe without momentum makes the whole observation invalid, also a warm-up one', async () => {
  for (const dead of [0, 7, 11]) {
    const { shell, sleep } = phone({ dead });
    const swipes = await observe(shell, sleep, 1080, 2400);
    expect(() => rows(swipes)).toThrow(`swipe ${dead + 1}: the list did not move on`);
  }
});

test('a page that never stands still ends the run', async () => {
  const { shell, sleep } = phone({ prices: true });
  await expect(observe(shell, sleep, 1080, 2400)).rejects.toThrow('did not stand still within 10 s');
});
