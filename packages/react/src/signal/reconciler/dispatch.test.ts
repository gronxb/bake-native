import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  ContinuousEventPriority,
  DefaultEventPriority,
  DiscreteEventPriority,
  NoEventPriority,
} from 'react-reconciler/constants.js';
import {
  createDispatcher,
  invokeCaptureOnEntry,
  invokeOnEntry,
  invokeRefListeners,
  resolveDispatchPriority,
} from './dispatch.js';
import { getDomElement } from './dom-element.js';
import { registerHandlers } from './handlers.js';
import { createRendererState } from './state.js';

test('resolveDispatchPriority classifies continuous, default, and discrete events', () => {
  assert.equal(resolveDispatchPriority('scroll'), ContinuousEventPriority);
  assert.equal(resolveDispatchPriority('pointermove'), ContinuousEventPriority);
  assert.equal(resolveDispatchPriority('load'), DefaultEventPriority);
  assert.equal(resolveDispatchPriority('error'), DefaultEventPriority);
  assert.equal(resolveDispatchPriority('animationend'), DefaultEventPriority);
  assert.equal(resolveDispatchPriority('transitionend'), DefaultEventPriority);
  assert.equal(resolveDispatchPriority('click'), DiscreteEventPriority);
  assert.equal(resolveDispatchPriority('keydown'), DiscreteEventPriority);
});

test('invokeRefListeners supports press/click aliasing, handleEvent objects, and stopImmediatePropagation', () => {
  const order: string[] = [];
  const control = { propagationStopped: false, immediateStopped: false, defaultPrevented: false };
  const ev = { currentTarget: { id: 'el' } };
  const meta = {
    refListeners: new Map<string, Set<any>>([
      [
        'click',
        new Set([
          function (this: any) {
            order.push(`fn1:${this.id}`);
            control.immediateStopped = true;
          },
          () => order.push('fn2:should-not-run'),
        ]),
      ],
      ['press', new Set([{ handleEvent: () => order.push('press:should-not-run') }])],
    ]),
  };

  assert.equal(invokeRefListeners(meta, false, 'press', ev, control), true);
  assert.deepEqual(order, ['fn1:el']);

  // handleEvent object works when not stopped
  const objOrder: string[] = [];
  const okControl = { propagationStopped: false, immediateStopped: false, defaultPrevented: false };
  const objMeta = {
    refListeners: new Map<string, Set<any>>([
      ['keydowncapture', new Set([{ handleEvent: (e: any) => objOrder.push(e.key) }])],
    ]),
  };
  assert.equal(invokeRefListeners(objMeta, true, 'keydown', { key: 'Enter' }, okControl), true);
  assert.deepEqual(objOrder, ['Enter']);
});

test('invokeCaptureOnEntry and invokeOnEntry route capture, change dedup, dismiss variants, and custom fallback', () => {
  const calls: string[] = [];
  assert.equal(invokeCaptureOnEntry({ onKeyDownCapture: () => calls.push('kdCap') }, 'keydown', {}), true);
  assert.equal(invokeCaptureOnEntry({}, 'keydown', {}), false);

  // Dialog dismiss -> onClose; popover dismiss -> onToggle; modal dismiss -> onRequestClose + onClose
  const dlgEntry = { onClose: () => calls.push('dlgClose'), onRequestClose: () => calls.push('wrong') };
  invokeOnEntry(dlgEntry, 'dismiss', {}, { isDialogDismiss: true, isPopoverDismiss: false });

  const popEntry = { onToggle: () => calls.push('popToggle') };
  invokeOnEntry(popEntry, 'dismiss', {}, { isDialogDismiss: false, isPopoverDismiss: true });

  const modalEntry = {
    onRequestClose: () => calls.push('modalReqClose'),
    onClose: () => calls.push('modalClose'),
  };
  invokeOnEntry(modalEntry, 'dismiss', {}, { isDialogDismiss: false, isPopoverDismiss: false });

  // load falls back to onCustomEvent with ev.detail populated
  const loadEv: any = {};
  invokeOnEntry({ onCustomEvent: (e: any) => calls.push(`custom:${e.detail.ok}`) }, 'load', loadEv, {
    parsed: { ok: 1 },
    extra: null,
  });

  assert.deepEqual(calls, ['kdCap', 'dlgClose', 'popToggle', 'modalReqClose', 'modalClose', 'custom:1']);
});

test('createDispatcher runs capture -> target -> bubble, pointer capture routing, global resize, and return bitmask', () => {
  const state = createRendererState();
  let nextKey = 1;
  const keys = new WeakMap();
  const bn = {
    key(h: any) {
      if (!keys.has(h)) keys.set(h, nextKey++);
      return keys.get(h);
    },
    handlers: () => {},
  };

  let priority = NoEventPriority;
  let layoutFlushCalls = 0;
  const domContext = { state, getBn: () => bn, scheduleHydrationCommit: () => {} };
  const dispatch = createDispatcher({
    state,
    domContext,
    getPriority: () => priority,
    setPriority: (p: number) => {
      priority = p;
    },
    flushSyncWork: (fn: () => void) => fn(),
    flushLayoutListeners: () => {
      layoutFlushCalls++;
    },
  });

  // Global resize/layout at key 0
  assert.equal(dispatch(0, 'resize', 0, null), 1);
  assert.equal(layoutFlushCalls, 1);

  // Unknown key returns 0
  assert.equal(dispatch(999, 'click', 0, null), 0);

  // Capture -> target -> bubble ordering + defaultPrevented bit (1 | 2 = 3)
  const parent = { id: 'parent' };
  const child = { id: 'child' };
  state.parentOf.set(child, parent);

  const phases: string[] = [];
  registerHandlers(state, bn, parent, state.getMeta(parent), {
    onKeyDownCapture: (e: any) => phases.push(`parent:cap:${e.eventPhase}`),
    onKeyDown: (e: any) => {
      phases.push(`parent:bub:${e.eventPhase}`);
      e.preventDefault();
    },
  });
  registerHandlers(state, bn, child, state.getMeta(child), {
    onKeyDownCapture: (e: any) => phases.push(`child:cap:${e.eventPhase}`),
    onKeyDown: (e: any) => phases.push(`child:tgt:${e.eventPhase}`),
  });

  const childEl = getDomElement(child, domContext)!;
  childEl.addEventListener('keydown', (e: any) => phases.push(`child:ref:${e.eventPhase}`));

  const res = dispatch(bn.key(child), 'keydown', 13, JSON.stringify({ key: 'Enter' }));
  assert.equal(res, 3); // handled (1) | defaultPrevented (2)
  assert.deepEqual(phases, ['parent:cap:1', 'child:cap:2', 'child:tgt:2', 'child:ref:2', 'parent:bub:3']);
  assert.equal(priority, NoEventPriority);

  // Pointer capture routes pointermove & pointerup to capturing handle and releases on pointerup
  const movedOn: string[] = [];
  registerHandlers(state, bn, parent, state.getMeta(parent), {
    onPointerMove: () => movedOn.push('parent:move'),
    onPointerUp: () => movedOn.push('parent:up'),
  });
  registerHandlers(state, bn, child, state.getMeta(child), {
    onPointerMove: () => movedOn.push('child:move'),
    onPointerUp: () => movedOn.push('child:up'),
  });
  getDomElement(parent, domContext)!.setPointerCapture(5);
  assert.equal(dispatch(bn.key(child), 'pointermove', 0, JSON.stringify({ pointerId: 5 })), 1);
  assert.equal(dispatch(bn.key(child), 'pointerup', 0, JSON.stringify({ pointerId: 5 })), 1);
  assert.equal(getDomElement(parent, domContext)!.hasPointerCapture(5), false);
  assert.equal(dispatch(bn.key(child), 'pointermove', 0, JSON.stringify({ pointerId: 5 })), 1);
  assert.deepEqual(movedOn, ['parent:move', 'parent:up', 'child:move', 'parent:move']);
});
