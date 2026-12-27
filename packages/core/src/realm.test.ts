import { afterEach, expect, test, vi } from 'vitest';
import { REALM, realmOf } from './realm.js';
import { installWebAbort } from './web-abort.js';

afterEach(() => vi.useRealTimers());

/** A second global object, as a frame or a test has it, with a `DOMException` of its own. */
function second() {
  class DOMException extends Error {
    constructor(message: string, name: string) {
      super(message);
      this.name = name;
    }
  }
  const calls: string[] = [];
  const g: Record<string, any> = {
    DOMException,
    setTimeout: (fn: () => void, ms: number) => (calls.push(`set ${ms}`), fn(), 7),
    clearTimeout: (id: number) => calls.push(`clear ${id}`),
  };
  return { g, calls };
}

test('timers that are replaced later are the ones that run', () => {
  // `REALM` was made when the module loaded, before this test clock.
  vi.useFakeTimers();
  const ran = vi.fn();
  REALM.setTimeout(ran, 50);
  REALM.clearTimeout(REALM.setTimeout(ran, 60));
  expect(ran).not.toHaveBeenCalled();
  vi.advanceTimersByTime(100);
  expect(ran).toHaveBeenCalledTimes(1);
});

test('a `DOMException` that is installed later is the one that is thrown', () => {
  const { g } = second();
  const { DOMException } = g;
  g.DOMException = undefined;
  const realm = realmOf(g);
  expect(realm.exception('a', 'AbortError')).toBeInstanceOf(globalThis.DOMException);
  g.DOMException = DOMException;
  expect(realm.exception('a', 'AbortError')).toBeInstanceOf(DOMException);
});

test('two global objects keep their own errors and timers', () => {
  const [a, b] = [second(), second()];
  installWebAbort(a.g, { force: true });
  installWebAbort(b.g, { force: true });
  const signals = [a, b].map(({ g }) => g.AbortSignal.timeout(5));
  expect(signals[0].reason).toBeInstanceOf(a.g.DOMException);
  expect(signals[1].reason).toBeInstanceOf(b.g.DOMException);
  expect(signals[1].reason).not.toBeInstanceOf(a.g.DOMException);
  expect(signals[0].reason).toMatchObject({ name: 'TimeoutError' });
  expect([a.calls, b.calls]).toEqual([['set 5'], ['set 5']]);
});

test('a handle is let go when there is no timer function', () => {
  vi.stubGlobal('clearTimeout', undefined);
  const unref = vi.fn();
  realmOf({}).clearTimeout({ unref });
  vi.unstubAllGlobals();
  expect(unref).toHaveBeenCalledTimes(1);
});
