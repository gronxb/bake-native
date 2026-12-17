import assert from 'node:assert/strict';
import { test } from 'vitest';
import {
  HANDLER_ANIMATION,
  HANDLER_BLUR,
  HANDLER_CHANGE,
  HANDLER_DISMISS,
  HANDLER_FOCUS,
  HANDLER_INPUT,
  HANDLER_KEY,
  HANDLER_LAYOUT,
  HANDLER_LOAD,
  HANDLER_POINTER,
  HANDLER_PRESS,
  HANDLER_SCROLL,
  HANDLER_SUBMIT,
  HANDLER_TRANSITION,
} from '@bake-native/core/host';
import {
  buildHandlerEntry,
  computeHandlerMask,
  computeRefListenerMask,
  registerHandlers,
  unregisterHandlers,
} from './handlers.js';
import { createRendererState } from './state.js';

const noop = () => {};

test('computeHandlerMask maps React & RN event props to native handler bits', () => {
  assert.equal(computeHandlerMask({}), 0);
  assert.equal(computeHandlerMask({ onClick: noop }), HANDLER_PRESS);
  assert.equal(computeHandlerMask({ onPress: noop }), HANDLER_PRESS);
  assert.equal(computeHandlerMask({ onBind: noop }), HANDLER_SCROLL);
  assert.equal(computeHandlerMask({ onUnbind: noop }), HANDLER_SCROLL);

  // Text input onChange sets both HANDLER_INPUT and HANDLER_CHANGE; checkbox/radio only sets HANDLER_CHANGE
  assert.equal(computeHandlerMask({ onChange: noop }), HANDLER_INPUT | HANDLER_CHANGE);
  assert.equal(computeHandlerMask({ type: 'checkbox', onChange: noop }), HANDLER_CHANGE);
  assert.equal(computeHandlerMask({ type: 'radio', onChange: noop }), HANDLER_CHANGE);

  // Beforeinput / composition require both INPUT and KEY bits
  assert.equal(computeHandlerMask({ onBeforeInput: noop }), HANDLER_INPUT | HANDLER_KEY);
  assert.equal(computeHandlerMask({ onCompositionEndCapture: noop }), HANDLER_INPUT | HANDLER_KEY);

  // Blur also enables focus bit
  assert.equal(computeHandlerMask({ onBlur: noop }), HANDLER_BLUR | HANDLER_FOCUS);
  assert.equal(computeHandlerMask({ onFocus: noop }), HANDLER_FOCUS);
  assert.equal(computeHandlerMask({ onKeyDownCapture: noop }), HANDLER_KEY);
  assert.equal(computeHandlerMask({ onPointerMove: noop }), HANDLER_POINTER);
  assert.equal(computeHandlerMask({ onSubmitEditing: noop }), HANDLER_SUBMIT);
  assert.equal(computeHandlerMask({ onParentLayout: noop }), HANDLER_LAYOUT);
  assert.equal(computeHandlerMask({ onCustomEvent: noop }), HANDLER_LOAD);
  assert.equal(computeHandlerMask({ onAnimationEnd: noop }), HANDLER_ANIMATION);
  assert.equal(computeHandlerMask({ onTransitionEnd: noop }), HANDLER_TRANSITION);
  assert.equal(computeHandlerMask({ onToggle: noop }), HANDLER_DISMISS);
  assert.equal(computeHandlerMask({ onRequestClose: noop }), HANDLER_DISMISS);
});

test('computeRefListenerMask strips capture suffix and combines ref listener bits', () => {
  assert.equal(computeRefListenerMask(null), 0);
  assert.equal(computeRefListenerMask({ refListeners: null }), 0);

  const meta = {
    refListeners: new Map([
      ['clickcapture', new Set([noop])],
      ['blur', new Set([noop])],
      ['beforeinputcapture', new Set([noop])],
    ]),
  };
  assert.equal(
    computeRefListenerMask(meta),
    HANDLER_PRESS | HANDLER_BLUR | HANDLER_FOCUS | HANDLER_INPUT | HANDLER_KEY,
  );
});

test('buildHandlerEntry normalizes aliases (onClick->onPress, onSubmitEditing->onSubmit, onDismiss->onRequestClose)', () => {
  const onClick = () => {};
  const onSubmitEditing = () => {};
  const onParentLayout = () => {};
  const onDismiss = () => {};
  const entry = buildHandlerEntry({ onClick, onSubmitEditing, onParentLayout, onDismiss });
  assert.equal(entry.onPress, onClick);
  assert.equal(entry.onSubmit, onSubmitEditing);
  assert.equal(entry.onLayout, onParentLayout);
  assert.equal(entry.onRequestClose, onDismiss);
  assert.equal(entry.onFocus, null);
});

test('registerHandlers and unregisterHandlers maintain bn.handlers, layoutEntries, and handlersByKey', () => {
  const state = createRendererState();
  const handle = { id: 1 };
  const parent = { id: 0 };
  state.parentOf.set(handle, parent);
  const calls: Array<[any, number]> = [];
  const bn = {
    key: () => 42,
    handlers: (h: any, mask: number) => calls.push([h, mask]),
  };

  const meta = state.getMeta(handle);
  const onLayout = () => {};
  registerHandlers(state, bn, handle, meta, { onClick: noop, onLayout });
  assert.deepEqual(calls, [[handle, HANDLER_PRESS | HANDLER_LAYOUT]]);
  assert.equal(state.layoutEntries.has(handle), true);
  assert.equal(state.handlersByKey.get(42)?.onPress, noop);
  assert.equal(state.handleByKey.get(42), handle);

  // Re-registering with identical mask does not re-emit bn.handlers
  registerHandlers(state, bn, handle, meta, { onClick: noop, onLayout });
  assert.equal(calls.length, 1);

  // Removing onLayout clears layoutEntries and lastLayout; removing all handlers clears handlersByKey
  meta.lastLayout = { x: 0, y: 0, width: 10, height: 10 };
  registerHandlers(state, bn, handle, meta, {});
  assert.deepEqual(calls[1], [handle, 0]);
  assert.equal(state.layoutEntries.has(handle), false);
  assert.equal(meta.lastLayout, null);
  assert.equal(state.handlersByKey.has(42), false);

  // Re-register then unregister clears maps and resets meta.key
  registerHandlers(state, bn, handle, meta, { onFocus: noop, onLayout });
  unregisterHandlers(state, handle);
  assert.equal(state.layoutEntries.has(handle), false);
  assert.equal(state.parentOf.has(handle), false);
  assert.equal(state.handlersByKey.has(42), false);
  assert.equal(state.handleByKey.has(42), false);
  assert.equal(meta.key, undefined);
  assert.equal(meta.onLayout, null);
});
