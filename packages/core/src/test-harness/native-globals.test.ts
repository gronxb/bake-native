import assert from 'node:assert/strict';
import { test } from 'vitest';
import { createAnimationFrames, installNativeTestGlobals } from './native-globals.js';

function manualClock() {
  let now = 0;
  let nextTimer = 1;
  const timers = new Map<number, () => void>();
  const microtasks: (() => void)[] = [];
  return {
    timers,
    microtasks,
    performance: { now: () => now },
    setTimeout(fn: () => void) {
      const id = nextTimer++;
      timers.set(id, fn);
      return id;
    },
    clearTimeout(id: number) {
      timers.delete(id);
    },
    queueMicrotask(fn: () => void) {
      microtasks.push(fn);
    },
    tick(ms = 16) {
      now += ms;
      const due = [...timers];
      timers.clear();
      for (const [, fn] of due) fn();
    },
  };
}

test('installs requestAnimationFrame and cancelAnimationFrame only where the environment lacks them', () => {
  const bare: Record<string, unknown> = {};
  const frames = installNativeTestGlobals(bare);
  assert.ok(frames);
  assert.equal(typeof bare.requestAnimationFrame, 'function');
  assert.equal(typeof bare.cancelAnimationFrame, 'function');

  const own = () => 7;
  const provided: Record<string, unknown> = { requestAnimationFrame: own, cancelAnimationFrame: own };
  assert.equal(installNativeTestGlobals(provided), null);
  assert.equal(provided.requestAnimationFrame, own, 'a jsdom or user-provided rAF is left alone');
});

test('callbacks requested before a frame run together with one timestamp; ones requested inside run next frame', () => {
  const clock = manualClock();
  const frames = createAnimationFrames(clock);
  const seen: string[] = [];

  const a = frames.request((t) => {
    seen.push(`a@${t}`);
    frames.request((t2) => seen.push(`c@${t2}`));
  });
  const b = frames.request((t) => seen.push(`b@${t}`));
  assert.equal(typeof a, 'number');
  assert.ok(a > 0 && b > a, 'ids are increasing positive numbers, like the native host');
  assert.equal(clock.timers.size, 1, 'one timer per frame, not per callback');

  clock.tick();
  assert.deepEqual(seen, ['a@16', 'b@16']);
  clock.tick();
  assert.deepEqual(seen, ['a@16', 'b@16', 'c@32']);
  assert.equal(clock.timers.size, 0, 'no frame is scheduled once the queue is empty');
});

test('cancelAnimationFrame drops a pending callback, also one later in the frame being run', () => {
  const clock = manualClock();
  const frames = createAnimationFrames(clock);
  const seen: string[] = [];

  const dropped = frames.request(() => seen.push('dropped'));
  frames.cancel(dropped);
  assert.equal(clock.timers.size, 0, 'cancelling the only callback cancels the frame');

  let later = 0;
  frames.request(() => {
    seen.push('first');
    frames.cancel(later);
  });
  later = frames.request(() => seen.push('later'));
  frames.cancel(9999);
  frames.cancel(undefined as unknown as number);
  clock.tick();
  assert.deepEqual(seen, ['first']);
});

test('a non-function callback returns 0 like the native host, and reset drops every pending frame', () => {
  const clock = manualClock();
  const frames = createAnimationFrames(clock);
  assert.equal(frames.request(null as unknown as (time: number) => void), 0);
  assert.equal(clock.timers.size, 0);

  const seen: number[] = [];
  frames.request((t) => seen.push(t));
  frames.reset();
  assert.equal(clock.timers.size, 0);
  clock.tick();
  assert.deepEqual(seen, []);
});

test('a throwing callback does not stop the rest of its frame and is rethrown as an uncaught error', () => {
  const clock = manualClock();
  const frames = createAnimationFrames(clock);
  const seen: string[] = [];
  frames.request(() => {
    throw new Error('boom');
  });
  frames.request(() => seen.push('after'));
  clock.tick();
  assert.deepEqual(seen, ['after']);
  assert.equal(clock.microtasks.length, 1);
  assert.throws(() => clock.microtasks[0](), /boom/);
});

test('frames read the clock at call time, so fake timers installed later still drive them', () => {
  const env: Record<string, any> = {};
  installNativeTestGlobals(env);
  const clock = manualClock();
  Object.assign(env, {
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    performance: clock.performance,
    queueMicrotask: clock.queueMicrotask,
  });
  const seen: number[] = [];
  env.requestAnimationFrame((t: number) => seen.push(t));
  clock.tick(16);
  assert.deepEqual(seen, [16]);
});
