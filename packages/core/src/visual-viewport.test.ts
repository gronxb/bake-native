// node --test packages/core/src/visual-viewport.test.ts
// visualViewport on the native targets (visual-viewport.js), driven by __bakeVisualViewport.
import assert from 'node:assert/strict';
import { test, vi } from 'vitest';
import { VISUAL_VIEWPORT_EVENT, installVisualViewport } from './visual-viewport.js';

function sandbox(viewport: any = { width: 393, height: 852, scale: 3 }) {
  const hostListeners = new Map();
  const g: any = {
    __bnViewport: viewport,
    performance: { now: () => 42.5 },
  };
  const vv = installVisualViewport(g, hostListeners);
  const host = (payload: any) => {
    for (const fn of hostListeners.get(VISUAL_VIEWPORT_EVENT)) fn(payload);
  };
  return { g, vv, host, hostListeners };
}

test('initial state is deterministic from __bnViewport and ignores DPR scale', () => {
  const { g, vv } = sandbox({ width: 393, height: 852, scale: 3 });
  assert.equal(g.visualViewport, vv);
  assert.ok(!Object.keys(g).includes('visualViewport'), 'installed non-enumerable');
  assert.equal(vv.width, 393);
  assert.equal(vv.height, 852);
  assert.equal(vv.offsetLeft, 0);
  assert.equal(vv.offsetTop, 0);
  assert.equal(vv.pageLeft, 0);
  assert.equal(vv.pageTop, 0);
  assert.equal(vv.scale, 1);

  const empty = sandbox(null);
  assert.equal(empty.vv.width, 0);
  assert.equal(empty.vv.height, 0);
  assert.equal(empty.vv.scale, 1);
});

test('resize and scroll events update state before firing and deduplicate identical payloads', () => {
  const { vv, host } = sandbox({ width: 393, height: 852, scale: 3 });
  const seen = [];
  vv.addEventListener('resize', function (e) {
    seen.push([
      'resize',
      e.target === vv,
      e.currentTarget === vv,
      this === vv,
      vv.width,
      vv.height,
      vv.scale,
      e.timeStamp,
    ]);
  });
  vv.addEventListener('scroll', function (e) {
    seen.push(['scroll', e.target === vv, vv.offsetLeft, vv.offsetTop, vv.pageLeft, vv.pageTop]);
  });

  // Identical to initial: nothing fires.
  host({ width: 393, height: 852, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  // Invalid payloads are ignored.
  host(null);
  host('bad');
  host([1, 2]);
  assert.deepEqual(seen, []);

  // Keyboard opens (height shrinks): resize only.
  host({ width: 393, height: 520, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  // Duplicate payload: nothing fires.
  host({ width: 393, height: 520, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1 });
  // Scroll only.
  host({ width: 393, height: 520, offsetLeft: 10, offsetTop: 20, pageLeft: 10, pageTop: 120, scale: 1 });
  // Both resize and scroll: resize fires before scroll, state already updated for both.
  host({ width: 393, height: 852, offsetLeft: 0, offsetTop: 0, pageLeft: 0, pageTop: 0, scale: 1.5 });

  assert.deepEqual(seen, [
    ['resize', true, true, true, 393, 520, 1, 42.5],
    ['scroll', true, 10, 20, 10, 120],
    ['resize', true, true, true, 393, 852, 1.5, 42.5],
    ['scroll', true, 0, 0, 0, 0],
  ]);
});

test('onresize and onscroll DOM event handler attribute semantics', () => {
  const { vv, host } = sandbox();
  assert.equal(vv.onresize, null);
  assert.equal(vv.onscroll, null);
  const events = [];
  const fn = function (e) {
    events.push([e.type, this === vv, vv.height]);
  };
  vv.onresize = fn;
  assert.equal(vv.onresize, fn);
  vv.onscroll = (e) => events.push([e.type, vv.offsetTop]);
  host({ width: 393, height: 500, offsetTop: 12 });
  assert.deepEqual(events, [
    ['resize', true, 500],
    ['scroll', 12],
  ]);
  // Non-function clears handler to null.
  vv.onresize = 'not a function';
  vv.onscroll = 42;
  assert.equal(vv.onresize, null);
  assert.equal(vv.onscroll, null);
  host({ width: 393, height: 852, offsetTop: 0 });
  assert.equal(events.length, 2);
});

test('addEventListener / removeEventListener: capture dedupe, once, handleEvent, snapshot, error isolation', () => {
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    const { vv, host } = sandbox();
    const order: string[] = [];
    const a = () => order.push('a');
    const b = { handleEvent: () => order.push('b') };
    vv.addEventListener('resize', a);
    vv.addEventListener('resize', a);
    vv.addEventListener('resize', a, true);
    vv.addEventListener('resize', b, { once: true });
    vv.addEventListener('resize', () => {
      throw new Error('boom');
    });
    let stopSecond = true;
    const late = () => order.push('late');
    const tail = () => order.push('tail');
    vv.addEventListener('resize', (e: any) => {
      order.push('guard');
      vv.addEventListener('resize', late);
      if (stopSecond) {
        vv.removeEventListener('resize', tail);
        e.stopImmediatePropagation();
      }
    });
    vv.addEventListener('resize', tail);

    host({ width: 393, height: 600 });
    assert.deepEqual(order, ['a', 'a', 'b', 'guard']);
    assert.equal(errSpy.mock.calls.length, 1);

    stopSecond = false;
    vv.removeEventListener('resize', a, { capture: true });
    host({ width: 393, height: 700 });
    assert.deepEqual(order, ['a', 'a', 'b', 'guard', 'a', 'guard', 'late']);
    assert.equal(errSpy.mock.calls.length, 2);
  } finally {
    errSpy.mockRestore();
  }
});

test('unknown event types throw TypeError', () => {
  const { vv } = sandbox();
  assert.throws(() => vv.addEventListener('click', () => {}), {
    name: 'TypeError',
    message: /only 'resize' and 'scroll' events/,
  });
  const noop = () => {};
  assert.throws(() => vv.removeEventListener('wheel', noop), TypeError);
});

test('extends EventTarget, preserves HTML onresize ordering, supports { signal }, and dispatches real Event instances', () => {
  const { g, vv, host } = sandbox();
  assert.equal(vv instanceof g.EventTarget, true);
  assert.equal(Object.prototype.toString.call(vv), '[object VisualViewport]');
  assert.throws(() => (Object.create(vv) as any).width, TypeError);

  const order: string[] = [];
  const ac = new AbortController();
  vv.addEventListener('resize', () => order.push('first'));
  vv.onresize = (e: any) => {
    assert.equal(e instanceof g.Event, true);
    assert.equal(e.isTrusted, true);
    order.push('onresize-1');
  };
  vv.addEventListener('resize', () => order.push('signal-listener'), { signal: ac.signal });
  vv.addEventListener('resize', () => order.push('last'));
  // Replacing onresize keeps its registration position between 'first' and 'signal-listener'
  vv.onresize = () => order.push('onresize-2');

  host({ width: 393, height: 600 });
  assert.deepEqual(order, ['first', 'onresize-2', 'signal-listener', 'last']);

  // Aborting signal removes listener; clearing and re-setting onresize moves it to the end
  ac.abort();
  vv.onresize = null;
  vv.onresize = () => order.push('onresize-end');
  host({ width: 393, height: 650 });
  assert.deepEqual(order, ['first', 'onresize-2', 'signal-listener', 'last', 'first', 'last', 'onresize-end']);

  // Synthetic dispatchEvent works
  const synthetic: boolean[] = [];
  vv.addEventListener('scroll', (e: any) => synthetic.push(e.isTrusted));
  vv.dispatchEvent(new g.Event('scroll'));
  assert.deepEqual(synthetic, [false]);
});

test('non-finite, negative dimension, and non-positive scale payloads are safely clamped or rejected', () => {
  const { vv, host } = sandbox({ width: NaN, height: -50, scale: 3 });
  assert.equal(vv.width, 0);
  assert.equal(vv.height, 0);
  assert.equal(vv.scale, 1);

  let events = 0;
  vv.addEventListener('resize', () => events++);
  vv.addEventListener('scroll', () => events++);

  // Non-finite and invalid scale values are ignored
  host({
    width: Infinity,
    height: NaN,
    offsetLeft: NaN,
    offsetTop: Infinity,
    pageLeft: -Infinity,
    pageTop: NaN,
    scale: 0,
  });
  host({ scale: -2 });
  host({ scale: NaN });
  assert.equal(vv.width, 0);
  assert.equal(vv.height, 0);
  assert.equal(vv.scale, 1);
  assert.equal(events, 0);

  // Valid size update followed by negative dimensions clamps to 0
  host({ width: 400, height: 800, scale: 2 });
  assert.equal(vv.width, 400);
  assert.equal(vv.height, 800);
  assert.equal(vv.scale, 2);
  host({ width: -10, height: -20 });
  assert.equal(vv.width, 0);
  assert.equal(vv.height, 0);
});

test('installVisualViewport is idempotent unless force=true (which detaches the previous host listener)', () => {
  const { g, vv, host, hostListeners } = sandbox();
  const seen: number[] = [];
  vv.addEventListener('resize', () => seen.push(vv.height));

  // Second install returns same instance and preserves listeners without duplicating host callback
  const vv2 = installVisualViewport(g, hostListeners);
  assert.equal(vv2, vv);
  assert.equal(hostListeners.get(VISUAL_VIEWPORT_EVENT).size, 1);

  host({ width: 393, height: 500 });
  assert.deepEqual(seen, [500]);

  // Force reinstall replaces instance and removes old host listener so old listeners stop firing
  const vv3 = installVisualViewport(g, hostListeners, { force: true });
  assert.notEqual(vv3, vv);
  assert.equal(g.visualViewport, vv3);
  assert.equal(hostListeners.get(VISUAL_VIEWPORT_EVENT).size, 1);

  host({ width: 393, height: 400 });
  assert.deepEqual(seen, [500]);
  assert.equal(vv3.height, 400);
});

test('a late viewport reader samples without subscribing, once listeners release observation', () => {
  const { g, vv, host } = sandbox();
  let height = 508;
  const observeKeyboard = vi.fn();
  g.__bn = { observeKeyboard, visualViewportState: () => ({ height }) };
  assert.equal(vv.height, 508);
  assert.equal(observeKeyboard.mock.calls.length, 0);
  const resize = vi.fn();
  vv.addEventListener('resize', resize, { once: true });
  height = 500;
  host(null);
  assert.equal(resize.mock.calls.length, 1);
  assert.deepEqual(observeKeyboard.mock.calls, [
    [4, true],
    [4, false],
  ]);
  height = 844;
  assert.equal(vv.height, 844);
});
