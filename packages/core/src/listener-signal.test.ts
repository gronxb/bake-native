import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'vitest';
import { installElementApi } from './element-api.js';
import { NativeListenerList } from './native-listeners.js';
import { VISIBILITY_EVENT, installVisibility } from './visibility.js';
import { BakeAbortController } from './web-abort.js';

test('listener list drops an old snapshot when a registration is replaced', () => {
  const calls: string[] = [];
  const list = new NativeListenerList(() => calls.push('empty'));
  const a = new AbortController();
  const fn = () => calls.push('called');
  list.add(fn, { signal: a.signal });
  const snapshot = [...list];
  list.remove(fn);
  list.add(fn, { once: true });
  a.abort();
  for (const listener of snapshot) listener({});
  for (const listener of [...list]) listener({});
  assert.deepEqual(calls, ['empty', 'empty', 'called']);
  assert.equal(list.size, 0);
});

function handle() {
  const ops: [string, number][] = [];
  const g = { __bakeElement: (_: number, _id: number, key: string, enabled: number) => ops.push([key, enabled]) };
  const api = installElementApi(g, () => null);
  const el = Object.assign(Object.create(api.proto), { id: 1 });
  const dispatch = (key = 'click') => api.runRefListeners(el.id, key, { currentTarget: el });
  return { api, el, dispatch, ops };
}

test('reading registration options may remove the last listener before adding another', () => {
  const { el, dispatch } = handle();
  const first = new AbortController();
  const second = new AbortController();
  const hits: string[] = [];
  el.addEventListener('click', () => hits.push('A'), { signal: first.signal });
  el.addEventListener('click', () => hits.push('B'), {
    get signal() {
      first.abort();
      return second.signal;
    },
  });
  dispatch();
  el.addEventListener('click', () => hits.push('C'));
  second.abort();
  dispatch();
  assert.deepEqual(hits, ['B', 'C']);
});

test('aborted signals never attach a native handler, including when already aborted', () => {
  const { el, dispatch, ops } = handle();
  const controller = new AbortController();
  const fail = () => assert.fail('aborted listener');
  el.addEventListener('click', fail, { signal: controller.signal });
  controller.abort();
  el.addEventListener('click', fail, { signal: controller.signal });
  dispatch();
  assert.deepEqual(ops, [
    ['click', 1],
    ['click', 0],
  ]);
  assert.throws(() => el.addEventListener('click', fail, { signal: {} }), TypeError);
});

test('a rejected native registration leaves no abort hook or listener table', () => {
  const api = installElementApi(
    {
      __bakeElement() {
        throw new Error('E_UNSUPPORTED: wheel');
      },
    },
    () => null,
  );
  const el = Object.assign(Object.create(api.proto), { id: 2 });
  const { signal } = new AbortController();
  assert.throws(() => el.addEventListener('wheel', () => {}, { signal }), { code: 'E_UNSUPPORTED', message: 'wheel' });
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  assert.equal(api.refListeners.size, 0);
});

test('listener identity ignores once and signal but distinguishes capture', () => {
  const { el, dispatch } = handle();
  const a = new AbortController();
  const b = new AbortController();
  let hits = 0;
  const fn = {
    handleEvent() {
      hits++;
    },
  };
  el.addEventListener('click', fn, { signal: a.signal });
  el.addEventListener('click', fn, { signal: b.signal, once: true });
  el.addEventListener('click', fn, { signal: b.signal, capture: true });
  b.abort();
  dispatch('clickcapture');
  dispatch();
  dispatch();
  assert.equal(hits, 2);
  a.abort();
  dispatch();
  assert.equal(hits, 2);
});

test('abort during dispatch invalidates the original snapshot before abort handlers run', () => {
  const { el, dispatch } = handle();
  const controller = new BakeAbortController();
  const calls: string[] = [];
  controller.signal.addEventListener('abort', (event) => {
    event.stopImmediatePropagation();
    dispatch();
  });
  const later = () => calls.push('later');
  el.addEventListener(
    'click',
    function (this: unknown) {
      assert.equal(this, el);
      calls.push('first');
      controller.abort();
      el.addEventListener('click', later);
    },
    { once: true },
  );
  el.addEventListener('click', later, { signal: controller.signal });
  dispatch();
  assert.deepEqual(calls, ['first']);
  dispatch();
  assert.deepEqual(calls, ['first', 'later']);
});

test('manual removal, once and destruction detach abort hooks without stale host operations', () => {
  const { api, el, dispatch, ops } = handle();
  const controller = new AbortController();
  const { signal } = controller;
  const fn = () => {};
  el.addEventListener('click', fn, { signal });
  el.removeEventListener('click', fn);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  el.addEventListener('click', fn, { signal, once: true });
  dispatch();
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  el.addEventListener('click', fn, { signal });
  assert.equal(getEventListeners(signal, 'abort').length, 1);
  api.destroyRefListeners(el.id);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
  controller.abort();
  assert.equal(ops.length, 5);
  assert.equal(api.refListeners.size, 0);
});

test('document abort removes visibility listeners and prevents re-registration', () => {
  const hosts = new Map();
  const doc = installVisibility({}, hosts);
  const controller = new BakeAbortController();
  const { signal } = controller;
  let count = 0;
  const fn = () => count++;
  doc.addEventListener('visibilitychange', fn, { signal });
  for (const cb of hosts.get(VISIBILITY_EVENT)) cb('hidden');
  assert.equal(count, 1);
  controller.abort();
  doc.addEventListener('visibilitychange', fn, { signal });
  for (const cb of hosts.get(VISIBILITY_EVENT)) cb('visible');
  assert.equal(count, 1);
});

test('stopImmediatePropagation stops the next ref listener on the same element', () => {
  const { api, el } = handle();
  const calls = [];
  el.addEventListener('click', (event) => {
    calls.push('first');
    event.stopImmediatePropagation();
  });
  el.addEventListener('click', () => calls.push('second'));
  api.runRefListeners(el.id, 'click', {
    currentTarget: el,
    stopImmediatePropagation() {
      this.__immediate = true;
    },
  });
  assert.deepEqual(calls, ['first']);
});
