import { expect, test } from 'vitest';
import { clockRate, launchClock } from './src/clock';
import { frames } from './src/frames';
import { player } from './src/game';

test('a launch slows the clock to a rate in (0, 1], and anything else is real time', () => {
  expect(clockRate('0.125')).toBe(0.125);
  expect(clockRate(0.5)).toBe(0.5);
  expect(clockRate('1')).toBe(1);
  for (const value of [undefined, null, '', ' ', 'fast', '0', '-1', '2', Infinity, NaN, {}]) {
    expect(clockRate(value), String(value)).toBe(1);
  }
});

test('the prop wins over the query, and the query is read only without one', () => {
  expect(launchClock('0.25', '?clock=0.5')).toBe(0.25);
  expect(launchClock(undefined, '?clock=0.5')).toBe(0.5);
  expect(launchClock(undefined, '?other=1')).toBe(1);
  expect(launchClock('', '?clock=0.5')).toBe(0.5);
  expect(launchClock(undefined, '')).toBe(1);
});

test('a slower clock runs every timer of the game at the same lower rate', () => {
  const run = (rate: number) => {
    const p = player();
    const queued: ((time: number) => void)[] = [];
    globalThis.requestAnimationFrame = ((cb: (time: number) => void) => queued.push(cb)) as any;
    globalThis.cancelAnimationFrame = (() => {}) as any;
    const loop = frames(
      p,
      () => {},
      () => {},
      rate,
    );
    loop.dash();
    // 30 frames of 16 ms of real time.
    for (let i = 0, time = 0; i <= 30 && queued.length; i++, time += 16) queued.shift()!(time);
    loop.stop();
    return p;
  };
  const saved = [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] as const;
  const real = run(1);
  const slow = run(0.125);
  // 480 ms of frames: 0.48 s of game time at real time, an eighth of it at 0.125.
  expect(real.dash).toBeCloseTo(1.5 - 0.48, 5);
  expect(slow.dash).toBeCloseTo(1.5 - 0.06, 5);
  expect(real.time).toBeCloseTo(0.48, 5);
  expect(slow.time).toBeCloseTo(0.06, 5);
  [globalThis.requestAnimationFrame, globalThis.cancelAnimationFrame] = saved;
});
