import assert from 'node:assert/strict';
import { test } from 'vitest';
import { spinWebElement, webSpinnerStyle } from './activity-indicator.js';

test('the web ring is three quarters of a border in the current color, its stroke a tenth of its side', () => {
  const small = webSpinnerStyle(20);
  assert.equal(small.borderWidth, 2);
  assert.equal(small.borderColor, 'currentColor');
  assert.equal(small.borderRightColor, 'transparent');
  assert.equal(small.borderRadius, '50%');
  assert.equal(webSpinnerStyle(36).borderWidth, 3.6);
  assert.equal(webSpinnerStyle(10).borderWidth, 1.5);
});

test('the ring turns once every 0.8 s until it is stopped', () => {
  const calls: any[] = [];
  let cancelled = false;
  const el = {
    animate(frames: any, opts: any) {
      calls.push({ frames, opts });
      return { cancel: () => (cancelled = true) };
    },
  };
  const stop = spinWebElement(el);
  assert.deepEqual(calls[0].frames, [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }]);
  assert.deepEqual(calls[0].opts, { duration: 800, iterations: Infinity });
  stop();
  assert.equal(cancelled, true);
  spinWebElement(null)();
  spinWebElement({})();
});
