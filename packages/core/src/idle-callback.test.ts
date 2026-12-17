// Conformance tests for BakeNative's W3C requestIdleCallback / cancelIdleCallback
// (packages/core/src/idle-callback.js).
import { describe, expect, test } from 'vitest';
import { createIdleScheduler, installIdleCallback } from './idle-callback.js';

/** Deterministic fake timer harness for testing deadline/timeout/cancellation without flakiness. */
function makeFakeClock() {
  let time = 1000;
  let nextTimerId = 1;
  const timers = new Map<number, { fireAt: number; fn: () => void }>();

  const setTimeoutFake = (fn: () => void, ms = 0) => {
    const id = nextTimerId++;
    timers.set(id, { fireAt: time + Math.max(0, ms), fn });
    return id;
  };
  const clearTimeoutFake = (id: number) => {
    timers.delete(id);
  };
  const advanceBy = (ms: number) => {
    const target = time + ms;
    while (true) {
      let earliestId: number | null = null;
      let earliestTime = Infinity;
      for (const [id, entry] of timers) {
        if (entry.fireAt <= target && entry.fireAt < earliestTime) {
          earliestTime = entry.fireAt;
          earliestId = id;
        }
      }
      if (earliestId === null) break;
      const entry = timers.get(earliestId)!;
      timers.delete(earliestId);
      time = entry.fireAt;
      entry.fn();
    }
    time = target;
  };

  return {
    now: () => time,
    advanceClockOnly: (ms: number) => {
      time += ms;
    },
    setTimeout: setTimeoutFake,
    clearTimeout: clearTimeoutFake,
    advanceBy,
    pendingCount: () => timers.size,
  };
}

describe('requestIdleCallback & cancelIdleCallback', () => {
  test('validates arguments: non-function callback or primitive options throws TypeError', () => {
    const { requestIdleCallback } = createIdleScheduler();
    expect(() => (requestIdleCallback as any)()).toThrow(TypeError);
    expect(() => (requestIdleCallback as any)(null)).toThrow(TypeError);
    expect(() => (requestIdleCallback as any)(123)).toThrow(TypeError);
    expect(() => (requestIdleCallback as any)('fn')).toThrow(TypeError);
    expect(() => requestIdleCallback(() => {}, 42 as any)).toThrow(TypeError);
    expect(() => requestIdleCallback(() => {}, 'bad' as any)).toThrow(TypeError);
  });

  test('returns monotonically increasing positive integer handles and invokes asynchronously', () => {
    const clock = makeFakeClock();
    const { requestIdleCallback } = createIdleScheduler({
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
    });

    const called: number[] = [];
    const h1 = requestIdleCallback(() => called.push(1));
    const h2 = requestIdleCallback(() => called.push(2));

    expect(Number.isInteger(h1) && h1 > 0).toBe(true);
    expect(Number.isInteger(h2) && h2 > h1).toBe(true);
    expect(called).toEqual([]); // must not run synchronously

    clock.advanceBy(10);
    expect(called).toEqual([1, 2]);
  });

  test('IdleDeadline.timeRemaining() is clamped to [0, 50] and decreases as time elapses', () => {
    const clock = makeFakeClock();
    const { requestIdleCallback } = createIdleScheduler({
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
      idleBudgetMs: 120, // intentionally above 50ms to verify W3C 50ms clamp
    });

    let samples: number[] = [];
    let didTimeoutValue: boolean | null = null;
    let tag = '';

    requestIdleCallback((deadline: any) => {
      didTimeoutValue = deadline.didTimeout;
      tag = Object.prototype.toString.call(deadline);
      samples.push(deadline.timeRemaining());
      clock.advanceClockOnly(15);
      samples.push(deadline.timeRemaining());
      clock.advanceClockOnly(40);
      samples.push(deadline.timeRemaining());
    });

    clock.advanceBy(5);
    expect(didTimeoutValue).toBe(false);
    expect(tag).toBe('[object IdleDeadline]');
    expect(samples[0]).toBe(50);
    expect(samples[1]).toBe(35);
    expect(samples[2]).toBe(0);
  });

  test('respects options.timeout: sets didTimeout=true and timeRemaining()===0 when timed out', () => {
    const clock = makeFakeClock();
    const { requestIdleCallback } = createIdleScheduler({
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
      idleDelayMs: 100, // idle period delayed past timeout
    });

    let result: { didTimeout: boolean; remaining: number; firedAt: number } | null = null;
    const start = clock.now();
    requestIdleCallback(
      (deadline: any) => {
        result = {
          didTimeout: deadline.didTimeout,
          remaining: deadline.timeRemaining(),
          firedAt: clock.now() - start,
        };
      },
      { timeout: 25 },
    );

    clock.advanceBy(24);
    expect(result).toBeNull();

    clock.advanceBy(1);
    expect(result).toEqual({
      didTimeout: true,
      remaining: 0,
      firedAt: 25,
    });
    // Ensure lingering idle timer was cleaned up
    expect(clock.pendingCount()).toBe(0);
  });

  test('options.timeout larger than idle delay runs before timeout with didTimeout=false', () => {
    const clock = makeFakeClock();
    const { requestIdleCallback } = createIdleScheduler({
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
      idleDelayMs: 5,
    });

    let result: { didTimeout: boolean; remaining: number } | null = null;
    requestIdleCallback(
      (deadline: any) => {
        result = { didTimeout: deadline.didTimeout, remaining: deadline.timeRemaining() };
      },
      { timeout: 500 },
    );

    clock.advanceBy(10);
    expect(result).not.toBeNull();
    expect(result!.didTimeout).toBe(false);
    expect(result!.remaining).toBeGreaterThan(0);
    expect(result!.remaining).toBeLessThanOrEqual(50);
    expect(clock.pendingCount()).toBe(0);
  });

  test('cancelIdleCallback cancels pending callback and ignores invalid/unknown handles', () => {
    const clock = makeFakeClock();
    const { requestIdleCallback, cancelIdleCallback } = createIdleScheduler({
      setTimeout: clock.setTimeout,
      clearTimeout: clock.clearTimeout,
      now: clock.now,
      idleDelayMs: 10,
    });

    const ran: string[] = [];
    const h1 = requestIdleCallback(() => ran.push('first'), { timeout: 50 });
    const h2 = requestIdleCallback(() => ran.push('second'));

    cancelIdleCallback(h1);
    // Double-cancel and invalid handles are silent no-ops
    expect(() => cancelIdleCallback(h1)).not.toThrow();
    expect(() => cancelIdleCallback(0)).not.toThrow();
    expect(() => cancelIdleCallback(-1)).not.toThrow();
    expect(() => cancelIdleCallback(99999)).not.toThrow();
    expect(() => (cancelIdleCallback as any)(undefined)).not.toThrow();
    expect(() => (cancelIdleCallback as any)(null)).not.toThrow();
    expect(() => (cancelIdleCallback as any)('not-a-handle')).not.toThrow();

    clock.advanceBy(100);
    expect(ran).toEqual(['second']);
    expect(h2).toBeGreaterThan(h1);
    expect(clock.pendingCount()).toBe(0);
  });

  test('works end-to-end with real timers via installIdleCallback', async () => {
    const g: Record<string, any> = { setTimeout, clearTimeout, performance };
    installIdleCallback(g);
    expect(typeof g.requestIdleCallback).toBe('function');
    expect(typeof g.cancelIdleCallback).toBe('function');

    // Existing implementation preserved unless force: true
    const keepReq = g.requestIdleCallback;
    installIdleCallback(g);
    expect(g.requestIdleCallback).toBe(keepReq);
    installIdleCallback(g, { force: true });
    expect(g.requestIdleCallback).not.toBe(keepReq);

    const deadline = await new Promise<any>((resolve) => {
      g.requestIdleCallback(resolve);
    });
    expect(deadline.didTimeout).toBe(false);
    expect(deadline.timeRemaining()).toBeGreaterThanOrEqual(0);
    expect(deadline.timeRemaining()).toBeLessThanOrEqual(50);
  });
});
