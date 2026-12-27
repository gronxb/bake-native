import { afterEach, expect, test } from 'vitest';
import { watchViewportChange } from './viewport-hook.js';

afterEach(() => delete globalThis.__bnOnViewportChange);

test('sessions share one hook, may leave in any order, and give back the hook that was there', () => {
  const calls = [];
  const before = () => calls.push('before');
  globalThis.__bnOnViewportChange = before;
  const leaveA = watchViewportChange(() => calls.push('a'));
  const leaveB = watchViewportChange(() => calls.push('b'));
  globalThis.__bnOnViewportChange();
  expect(calls.splice(0)).toEqual(['before', 'a', 'b']);
  leaveA();
  globalThis.__bnOnViewportChange();
  expect(calls.splice(0)).toEqual(['before', 'b']);
  leaveB();
  expect(globalThis.__bnOnViewportChange).toBe(before);
});

test('a listener that throws does not keep the others from running', () => {
  const calls = [];
  watchViewportChange(() => {
    throw new Error('first');
  });
  watchViewportChange(() => calls.push('second'));
  expect(() => globalThis.__bnOnViewportChange()).toThrow('first');
  expect(calls).toEqual(['second']);
});
