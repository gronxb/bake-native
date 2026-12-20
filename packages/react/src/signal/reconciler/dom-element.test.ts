import assert from 'node:assert/strict';
import { getEventListeners } from 'node:events';
import { test } from 'vitest';
import { HANDLER_KEY, HANDLER_PRESS } from '@bake-native/core/host';
import {
  formatDataset,
  getDomElement,
  normalizeBoundingRect,
  normalizeRefListenerKey,
  normalizeScrollToArgs,
} from './dom-element.js';
import { createRendererState } from './state.js';
import { invokeRefListeners } from './dispatch.js';
import { unregisterHandlers } from './handlers.js';

test('formatDataset, normalizeScrollToArgs, normalizeBoundingRect, normalizeRefListenerKey are pure', () => {
  assert.deepEqual(
    formatDataset(
      new Map<string, any>([
        ['id', 'ignored'],
        ['data-testid', 'card'],
        ['data-form-role', 'primary'],
        ['data-active', true],
      ]),
    ),
    { testid: 'card', formRole: 'primary', active: 'true' },
  );

  assert.deepEqual(normalizeScrollToArgs({ left: 10, top: 20, behavior: 'smooth' }, undefined), {
    x: 10,
    y: 20,
    animated: true,
  });
  assert.deepEqual(normalizeScrollToArgs({ x: 5, y: 15, animated: true }, undefined), {
    x: 5,
    y: 15,
    animated: true,
  });
  assert.deepEqual(normalizeScrollToArgs(30, 40), { x: 30, y: 40, animated: false });

  assert.deepEqual(normalizeBoundingRect({ x: 10, y: 20, width: 100, height: 50 }), {
    x: 10,
    y: 20,
    left: 10,
    top: 20,
    width: 100,
    height: 50,
    right: 110,
    bottom: 70,
  });
  assert.deepEqual(normalizeBoundingRect(null), {
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    width: 0,
    height: 0,
    right: 0,
    bottom: 0,
  });

  assert.deepEqual(normalizeRefListenerKey('KeyDown', true), {
    base: 'keydown',
    capture: true,
    key: 'keydowncapture',
  });
  assert.deepEqual(normalizeRefListenerKey('click', { capture: false }), {
    base: 'click',
    capture: false,
    key: 'click',
  });
});

test('getDomElement caches per handle and delegates DOM methods, transforms, popovers, and pointer capture', () => {
  const state = createRendererState();
  const handle = { id: 1 };
  const sourceHandle = { id: 2 };
  const calls: Array<any[]> = [];
  let commitCount = 0;

  const bn = {
    key: () => 7,
    attr: (h: any, k: string, v: any) => calls.push(['attr', k, v]),
    focus: (h: any, s: boolean) => calls.push(['focus', s]),
    blur: () => calls.push(['blur']),
    scrollTo: (h: any, x: number, y: number, a: boolean) => calls.push(['scrollTo', x, y, a]),
    rect: () => ({ x: 4, y: 8, width: 120, height: 40 }),
    translate: (h: any, tx: number, ty: number) => {
      calls.push(['translate', tx, ty]);
      return tx === 99; // simulate direct fast-path return true vs needing commit
    },
    transform: (h: any, a: number, b: number, c: number, d: number, tx: number, ty: number) => {
      calls.push(['transform', a, b, c, d, tx, ty]);
      return false;
    },
    opacity: (h: any, v: number) => calls.push(['opacity', v]),
    showPopover: (h: any, ld: boolean, src: any) => calls.push(['showPopover', ld, src]),
    hideOverlay: () => calls.push(['hideOverlay']),
    handlers: (h: any, m: number) => calls.push(['handlers', m]),
  };

  const ctx = {
    state,
    getBn: () => bn,
    scheduleHydrationCommit: () => {
      commitCount++;
    },
  };

  assert.equal(getDomElement(null, ctx), null);
  const el = getDomElement(handle, ctx)!;
  assert.equal(getDomElement(handle, ctx), el);

  const meta = state.getMeta(handle);
  meta.tagName = 'bake-textinput';
  meta.className = 'editor';
  assert.equal(el.tagName, 'BAKE-TEXTINPUT');
  assert.equal(el.type, '');
  assert.equal(el.getAttribute('class'), 'editor');
  assert.equal(el.getAttribute('missing'), null);

  el.id = 'bio';
  assert.equal(el.id, 'bio');
  assert.equal(el.getAttribute('id'), 'bio');

  el.value = 'hello';
  assert.equal(el.value, 'hello');
  assert.equal(commitCount, 1);

  el.focus();
  el.blur();
  el.scrollTo({ top: 50, behavior: 'smooth' });
  assert.equal(el.scrollTop, 50);

  let measured: any[] = [];
  el.measure((x: number, y: number, w: number, h: number) => {
    measured = [x, y, w, h];
  });
  assert.deepEqual(measured, [4, 8, 120, 40]);
  assert.equal(el.getBoundingClientRect().right, 124);

  // Pure translate fast path returning true skips commit
  el.setTransform({ _pure: 1, _tx: 99, _ty: 12 });
  assert.equal(commitCount, 1);
  // Identity matrix uses translate and schedules commit when return !== true
  el.setTransform(1, 0, 0, 1, 10, 20);
  assert.equal(commitCount, 2);
  // Full matrix uses transform
  el.setTransform(2, 0, 0, 2, 5, 6);
  assert.equal(commitCount, 3);
  el.setOpacity(0.5);
  assert.equal(commitCount, 4);

  // Pointer capture
  el.setPointerCapture(3);
  assert.equal(el.hasPointerCapture(3), true);
  el.releasePointerCapture(3);
  assert.equal(el.hasPointerCapture(3), false);

  // Popover toggle
  const sourceEl = getDomElement(sourceHandle, ctx);
  assert.equal(el.togglePopover({ source: sourceEl }), true);
  assert.ok(calls.some(([op, ld, src]) => op === 'showPopover' && ld === true && src === sourceHandle));
  assert.equal(el.togglePopover(), false);
  assert.ok(calls.some(([op]) => op === 'hideOverlay'));
});

test('getDomElement addEventListener/removeEventListener enforces supported events, once, and handler bitmask', () => {
  const state = createRendererState();
  const handle = { id: 10 };
  const maskUpdates: number[] = [];
  let commits = 0;

  const bn = {
    key: () => 10,
    handlers: (_h: any, mask: number) => maskUpdates.push(mask),
  };
  const el = getDomElement(handle, {
    state,
    getBn: () => bn,
    scheduleHydrationCommit: () => {
      commits++;
    },
  })!;

  assert.throws(
    () => el.addEventListener('wheel', () => {}),
    (err: any) => err.code === 'E_UNSUPPORTED' && /addEventListener\("wheel"\)/.test(err.message),
  );

  const fn = () => {};
  el.addEventListener('click', fn);
  assert.deepEqual(maskUpdates, [HANDLER_PRESS]);
  assert.equal(commits, 1);

  const onceFn = () => {};
  el.addEventListener('keydown', onceFn, { capture: true, once: true });
  assert.deepEqual(maskUpdates, [HANDLER_PRESS, HANDLER_PRESS | HANDLER_KEY]);

  // Removing the original function removes its once registration and updates the mask.
  el.removeEventListener('keydown', onceFn, { capture: true });
  assert.deepEqual(maskUpdates, [HANDLER_PRESS, HANDLER_PRESS | HANDLER_KEY, HANDLER_PRESS]);

  el.removeEventListener('click', fn);
  assert.deepEqual(maskUpdates, [HANDLER_PRESS, HANDLER_PRESS | HANDLER_KEY, HANDLER_PRESS, 0]);
  assert.equal(state.getMeta(handle).refListeners, null);
});

test('a signal getter may abort the previous listener without detaching its replacement', () => {
  const state = createRendererState();
  const handle = { id: 12 };
  const bn = { key: () => 12, handlers() {} };
  const el = getDomElement(handle, { state, getBn: () => bn, scheduleHydrationCommit() {} })!;
  const dispatch = () =>
    invokeRefListeners(state.getMeta(handle), false, 'click', { currentTarget: el }, { immediateStopped: false });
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

test('abort during a click releases the mask, skips stale callbacks and cleans up on unmount', () => {
  const state = createRendererState();
  const handle = { id: 11 };
  const updates: number[] = [];
  const bn = { key: () => 11, handlers: (_handle: unknown, mask: number) => updates.push(mask) };
  const el = getDomElement(handle, { state, getBn: () => bn, scheduleHydrationCommit() {} })!;
  const controller = new AbortController();
  const fail = () => assert.fail('unexpected click');
  el.addEventListener('click', () => controller.abort(), { once: true });
  el.addEventListener('click', fail, { signal: controller.signal });
  invokeRefListeners(state.getMeta(handle), false, 'click', { currentTarget: el }, { immediateStopped: false });
  el.addEventListener('click', fail, { signal: controller.signal });
  assert.deepEqual(updates, [HANDLER_PRESS, 0]);
  const next = new AbortController();
  el.addEventListener('click', fail, { signal: next.signal });
  unregisterHandlers(state, handle);
  assert.equal(getEventListeners(next.signal, 'abort').length, 0);
  next.abort();
  assert.deepEqual(updates, [HANDLER_PRESS, 0, HANDLER_PRESS]);
});

test('getDomElement exposes offset* and client* from bn.offsetMetrics and resolves offsetParent', () => {
  const state = createRendererState();
  const parentHandle = { id: 20 };
  const childHandle = { id: 21 };
  state.handleByKey.set(200, parentHandle);
  state.handleByKey.set(201, childHandle);

  const bn = {
    key: (h: any) => (h === parentHandle ? 200 : 201),
    rect: () => ({ x: 180, y: 240, width: 160, height: 80 }),
    offsetMetrics: (h: any) =>
      h === childHandle
        ? {
            left: 16.4,
            top: 24.6,
            width: 80.2,
            height: 40.4,
            clientLeft: 2,
            clientTop: 2,
            clientWidth: 76.2,
            clientHeight: 36.4,
            parentKey: 200,
          }
        : {
            left: 0,
            top: 0,
            width: 300,
            height: 300,
            clientLeft: 4,
            clientTop: 4,
            clientWidth: 292,
            clientHeight: 292,
            parentKey: 0,
          },
  };
  const ctx = { state, getBn: () => bn, scheduleHydrationCommit: () => {} };
  const parentEl = getDomElement(parentHandle, ctx)!;
  const childEl = getDomElement(childHandle, ctx)!;

  assert.equal(childEl.offsetLeft, 16);
  assert.equal(childEl.offsetTop, 25);
  assert.equal(childEl.offsetWidth, 80);
  assert.equal(childEl.offsetHeight, 40);
  assert.equal(childEl.clientLeft, 2);
  assert.equal(childEl.clientTop, 2);
  assert.equal(childEl.clientWidth, 76);
  assert.equal(childEl.clientHeight, 36);
  assert.equal(childEl.offsetParent, parentEl);
  assert.equal(parentEl.offsetParent, null);
});
