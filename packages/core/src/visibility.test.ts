// node --test packages/core/src/visibility.test.ts
// document.visibilityState / hidden / visibilitychange on the native targets (visibility.js),
// driven by the host event __bakeVisibility.
import assert from 'node:assert/strict';
import { test } from 'vitest';
import { VISIBILITY_EVENT, installVisibility } from './visibility.js';

function sandbox() {
  const errors = [];
  const hostListeners = new Map();
  const g = { console: { error: (e) => errors.push(e) }, performance: { now: () => 12.5 } };
  const doc = installVisibility(g, hostListeners);
  const host = (payload) => {
    for (const fn of hostListeners.get(VISIBILITY_EVENT)) fn(payload);
  };
  return { g, doc, host, errors };
}

test('starts visible; the host event flips the state and dispatches visibilitychange once per change', () => {
  const { g, doc, host } = sandbox();
  assert.equal(g.__bakeDocument, doc);
  assert.equal(doc.visibilityState, 'visible');
  assert.equal(doc.hidden, false);
  const seen = [];
  doc.addEventListener('visibilitychange', function (e) {
    seen.push([e.type, e.target === doc, this === doc, doc.visibilityState, doc.hidden, e.timeStamp]);
  });
  host('hidden');
  host('hidden');
  host('visible');
  host('bogus');
  assert.deepEqual(seen, [
    ['visibilitychange', true, true, 'hidden', true, 12.5],
    ['visibilitychange', true, true, 'visible', false, 12.5],
  ]);
});

test('listeners: added once per (fn, capture), removed, once, handleEvent objects, in order', () => {
  const { doc, host } = sandbox();
  const order = [];
  const a = () => order.push('a');
  const b = { handleEvent: () => order.push('b') };
  doc.addEventListener('visibilitychange', a);
  doc.addEventListener('visibilitychange', a);
  doc.addEventListener('visibilitychange', a, true);
  doc.addEventListener('visibilitychange', b, { once: true });
  host('hidden');
  assert.deepEqual(order, ['a', 'a', 'b']);
  doc.removeEventListener('visibilitychange', a, { capture: true });
  host('visible');
  assert.deepEqual(order, ['a', 'a', 'b', 'a']);
  doc.removeEventListener('visibilitychange', a);
  host('hidden');
  assert.deepEqual(order, ['a', 'a', 'b', 'a']);
});

test('a throwing listener is reported and the others still run; stopImmediatePropagation stops the rest', () => {
  const { doc, host, errors } = sandbox();
  const order = [];
  doc.addEventListener('visibilitychange', () => {
    throw new Error('boom');
  });
  doc.addEventListener('visibilitychange', (e) => {
    order.push(1);
    if (doc.hidden) e.stopImmediatePropagation();
  });
  doc.addEventListener('visibilitychange', () => order.push(2));
  host('hidden');
  host('visible');
  assert.deepEqual(order, [1, 1, 2]);
  assert.equal(errors.length, 2);
});

test('a listener removed during dispatch does not run; one added waits for the next change', () => {
  const { doc, host } = sandbox();
  const order = [];
  const late = () => order.push('late');
  const second = () => order.push('second');
  doc.addEventListener('visibilitychange', () => {
    order.push('first');
    doc.removeEventListener('visibilitychange', second);
    doc.addEventListener('visibilitychange', late);
  });
  doc.addEventListener('visibilitychange', second);
  host('hidden');
  assert.deepEqual(order, ['first']);
  host('visible');
  assert.deepEqual(order, ['first', 'first', 'late']);
});

test('other event types are a TypeError', () => {
  const { doc } = sandbox();
  assert.throws(() => doc.addEventListener('click', () => {}), {
    name: 'TypeError',
    message: /only 'visibilitychange'.*onPressOutside.*onRequestClose/,
  });
  const noop = () => {};
  assert.throws(() => doc.removeEventListener('scroll', noop), TypeError);
  for (const type of ['pointerdown', 'pointerup', 'pointermove', 'click', 'focusin', 'keydown'])
    assert.throws(() => doc.addEventListener(type, noop), TypeError, type);
});

test('documentElement and body reads and writes throw TypeError on native document', () => {
  const { doc } = sandbox();
  for (const prop of ['documentElement', 'body']) {
    assert.throws(() => doc[prop], {
      name: 'TypeError',
      message: /<View>\/<view>.*Appearance/,
    });
    assert.throws(
      () => {
        doc[prop] = {};
      },
      {
        name: 'TypeError',
        message: /<View>\/<view>.*Appearance/,
      },
    );
  }
});
