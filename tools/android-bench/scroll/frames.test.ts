import { expect, test } from 'vitest';
import { coasted, fling, isStill, observe, position, rows, vsyncs } from './frames.mjs';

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
    fling(list, lift, 900 * MS)
      .map(([, elapsed]) => Math.round(elapsed! * 60))
      .filter((n) => n !== 1);
  expect(longer(times)).toEqual([]);
  expect(longer(times.filter((_, i) => i !== 20))).toEqual([2]);
  // Around the lift (6 frames missing), and around the end of the measured time (10 missing).
  expect(longer(times.filter((t) => t < 90 * MS || t > 190 * MS))).toEqual([7]);
  expect(longer(times.filter((t) => t < 550 * MS || t > 700 * MS))).toEqual([11]);
});

test('a build that draws nothing gets the whole gap, and no repeat', () => {
  const gaps = (times: number[]) => fling(times, 100 * MS, 900 * MS).map(([, elapsed]) => Math.round(elapsed! * 1000));
  expect(gaps([90 * MS])).toEqual([810]);
  expect(gaps([])).toEqual([800]);
  expect(gaps([90 * MS, 300 * MS])).toEqual([210, 600]);
  expect(() => fling([], 100 * MS, 500 * MS)).toThrow('before the measured time was over');
});

const ROW = 168;
/** Rows as the page shows them, scrolled by `at` px. */
const screen = (at: number, name = 'text') =>
  Array.from({ length: 12 }, (_, i) => Math.floor(at / ROW) + i)
    .map((n) => {
      const top = 500 + n * ROW - at;
      return `<node ${name}="Asset #${n + 1}" class="x" bounds="[40,${Math.max(500, top)}][900,${top + ROW}]" />`;
    })
    .join('');

test('the position comes from whole rows, whatever row is cut off at the edge', () => {
  for (const name of ['text', 'content-desc'])
    for (const at of [0, 100, 168, 7130, 90_001])
      expect(position(screen(at, name)) - position(screen(0, name))).toBe(at);
  expect(() => position('<node text="Other page" bounds="[0,0][1,1]" />')).toThrow('0 rows');
});

test('only the position says whether the list coasted', () => {
  const height = 2400;
  // The finger moves 720 px, and 1200 px more have to follow. Every fourth swipe goes back.
  expect(() => coasted(0, { from: 0, to: 1920, height })).not.toThrow();
  expect(() => coasted(3, { from: 5000, to: 3080, height })).not.toThrow();
  expect(() => coasted(0, { from: 0, to: 1919, height })).toThrow('swipe 1: the list did not coast: 1199 px');
  expect(() => coasted(0, { from: 5000, to: 3000, height })).toThrow('did not coast');
  expect(() => coasted(3, { from: 0, to: 9000, height })).toThrow('did not coast');
  expect(() => coasted(0, { from: 0, to: undefined, height } as never)).toThrow('was not saved');
});

/** A phone with a list: a swipe that comes while the list moves only stops it, as on the device. */
function phone({ momentum = 2500, prices = false, dead = -1, frozen = -1 } = {}) {
  let now = 50_000 * MS;
  let drawn: number[] = [];
  let until = 0;
  let count = 0;
  let at = 10_000;
  let blank = false;
  const run = (ms: number) => {
    const to = now + ms * MS;
    for (let t = Math.ceil(now / STEP) * STEP; t < to; t += STEP) if (prices || (t < until && !blank)) drawn.push(t);
    now = to;
  };
  const shell = (command: string) => {
    if (command.startsWith('input swipe')) {
      const moving = now < until;
      const [, , , from, , to] = command.split(' ').map(Number) as [number, number, number, number, number, number];
      until = now + 60 * MS;
      run(60);
      const stops = moving || count === dead;
      blank = count++ === frozen;
      until = stops ? 0 : now + momentum * MS;
      at += from - to + (stops ? 0 : Math.sign(from - to) * 3000);
      run(20);
      return `${now / 1e9} 1.0\n`;
    }
    if (command.startsWith('uiautomator')) {
      run(2000);
      return screen(at);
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
    expect(() => rows(swipes)).toThrow(`swipe ${dead + 1}: the list did not coast`);
  }
});

test('a list that coasts without a frame counts as a long gap of its build', async () => {
  const { shell, sleep } = phone({ frozen: 7 });
  const longest = Math.max(...rows(await observe(shell, sleep, 1080, 2400)).map(([, elapsed]) => elapsed!));
  expect(longest).toBeGreaterThan(0.8);
});

test('a page that never stands still ends the run', async () => {
  const { shell, sleep } = phone({ prices: true });
  await expect(observe(shell, sleep, 1080, 2400)).rejects.toThrow('did not stand still within 10 s');
});
