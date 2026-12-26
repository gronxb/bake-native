import assert from 'node:assert/strict';
import { afterEach, beforeEach, test, vi } from 'vitest';
import { pressEvent, startLongPress } from './press.js';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the press event has the place of the click and stops the click below it', () => {
  let stopped = 0;
  const native = { offsetX: 1, offsetY: 2, pageX: 3, pageY: 4, timeStamp: 5 };
  // React wraps the browser's event. The one to stop is the wrapper.
  const event = pressEvent({ nativeEvent: native, stopPropagation: () => stopped++ });
  assert.equal(event.type, 'press');
  assert.deepEqual(event.nativeEvent, { locationX: 1, locationY: 2, pageX: 3, pageY: 4, timestamp: 5 });
  event.stopPropagation();
  assert.equal(stopped, 1);
  assert.deepEqual(pressEvent(native).nativeEvent, event.nativeEvent);
  pressEvent(undefined).stopPropagation();
});

test('a long press counts from the touch, uses the press up and can be cancelled', () => {
  const log: string[] = [];
  const start = (heldMs: number, delay?: number) =>
    startLongPress({ heldMs, useUp: () => log.push('used up') }, () => log.push('long'), delay);
  start(100);
  vi.advanceTimersByTime(399);
  assert.deepEqual(log, []);
  vi.advanceTimersByTime(1);
  assert.deepEqual(log.splice(0), ['used up', 'long']);
  start(0, 50)();
  vi.advanceTimersByTime(600);
  assert.deepEqual(log, []);
});

test('a long press that stops its event keeps the ones around it from running, on every target', () => {
  // The web gives each element around the pressed one the same event, a native target one with the same `press`.
  for (const [target, startOf] of [
    ['web', (touch: object) => ({ nativeEvent: touch })],
    ['native', (touch: object) => ({ press: touch, useUp() {} })],
  ] as const) {
    const run = (stops: boolean[], delays = [500, 500]) => {
      const log: string[] = [];
      const touch = {};
      ['inner', 'outer'].forEach((name, index) =>
        startLongPress(
          startOf(touch),
          (event) => {
            log.push(name);
            if (stops[index]) event.stopPropagation();
          },
          delays[index],
        ),
      );
      vi.advanceTimersByTime(1000);
      return log;
    };
    assert.deepEqual(run([false, false]), ['inner', 'outer'], target);
    assert.deepEqual(run([true, false]), ['inner'], target);
    assert.deepEqual(run([true, false], [300, 600]), ['inner'], target);
    // An event does not go inwards: the outer one stops nothing.
    assert.deepEqual(run([false, true], [600, 300]), ['outer', 'inner'], target);
    // The next press begins anew.
    assert.deepEqual(run([false, false]), ['inner', 'outer'], target);
  }
});

test('on the web the click after a long press reaches no one, a click of a key does', () => {
  const page = new EventTarget();
  vi.stubGlobal('window', page);
  const seen: string[] = [];
  // The window is the first to see a click. The app sees it if it goes on from there.
  const click = (detail: number) => {
    const stopImmediatePropagation = vi.fn();
    page.dispatchEvent(Object.assign(new Event('click'), { detail, stopImmediatePropagation }));
    if (!stopImmediatePropagation.mock.calls.length) seen.push('click');
  };
  const hold = () => {
    startLongPress({}, () => seen.push('long'), 10);
    vi.advanceTimersByTime(10);
  };
  hold();
  click(1);
  assert.deepEqual(seen.splice(0), ['long']);
  click(1);
  assert.deepEqual(seen.splice(0), ['click']);
  hold();
  click(0);
  assert.deepEqual(seen.splice(0), ['long', 'click']);
  // The finger left and no click came. The next press begins.
  hold();
  page.dispatchEvent(new Event('pointerdown'));
  click(1);
  assert.deepEqual(seen, ['long', 'click']);
});
