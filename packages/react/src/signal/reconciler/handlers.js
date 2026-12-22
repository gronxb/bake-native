// Event handler bitmask calculation and per-handle listener registration.

import {
  HANDLER_ANIMATION,
  HANDLER_BLUR,
  HANDLER_BUTTON,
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
  standsForButton,
} from '@bake-native/core/host';
import { REF_EVENT_MASK } from './constants.js';

export function computeRefListenerMask(meta) {
  let mask = 0;
  if (meta?.refListeners) {
    for (const key of meta.refListeners.keys()) {
      const base = key.endsWith('capture') ? key.slice(0, -7) : key;
      mask |= REF_EVENT_MASK[base] || 0;
    }
  }
  return mask;
}

export function computeHandlerMask(props) {
  let mask = 0;
  if (typeof props.onPress === 'function' || typeof props.onClick === 'function') mask |= HANDLER_PRESS;
  if (
    typeof props.onScroll === 'function' ||
    typeof props.onBind === 'function' ||
    typeof props.onUnbind === 'function'
  ) {
    mask |= HANDLER_SCROLL;
  }
  const isCheckLike = props.type === 'checkbox' || props.type === 'radio';
  if (
    typeof props.onInput === 'function' ||
    typeof props.onInputCapture === 'function' ||
    typeof props.onChangeText === 'function' ||
    (!isCheckLike && typeof props.onChange === 'function')
  ) {
    mask |= HANDLER_INPUT;
  }
  if (
    typeof props.onBeforeInput === 'function' ||
    typeof props.onBeforeInputCapture === 'function' ||
    typeof props.onCompositionStart === 'function' ||
    typeof props.onCompositionStartCapture === 'function' ||
    typeof props.onCompositionUpdate === 'function' ||
    typeof props.onCompositionUpdateCapture === 'function' ||
    typeof props.onCompositionEnd === 'function' ||
    typeof props.onCompositionEndCapture === 'function'
  ) {
    mask |= HANDLER_INPUT | HANDLER_KEY;
  }
  if (typeof props.onChange === 'function' || typeof props.onValueChange === 'function') mask |= HANDLER_CHANGE;
  if (typeof props.onFocus === 'function') mask |= HANDLER_FOCUS;
  if (typeof props.onBlur === 'function') mask |= HANDLER_BLUR | HANDLER_FOCUS;
  if (
    typeof props.onKeyDown === 'function' ||
    typeof props.onKeyDownCapture === 'function' ||
    typeof props.onKeyUp === 'function' ||
    typeof props.onKeyUpCapture === 'function'
  ) {
    mask |= HANDLER_KEY;
  }
  if (
    typeof props.onPointerDown === 'function' ||
    typeof props.onPointerMove === 'function' ||
    typeof props.onPointerUp === 'function' ||
    typeof props.onPointerCancel === 'function'
  ) {
    mask |= HANDLER_POINTER;
  }
  if (typeof props.onSubmit === 'function' || typeof props.onSubmitEditing === 'function') mask |= HANDLER_SUBMIT;
  if (typeof props.onLayout === 'function' || typeof props.onParentLayout === 'function') mask |= HANDLER_LAYOUT;
  if (
    typeof props.onLoad === 'function' ||
    typeof props.onError === 'function' ||
    typeof props.onCustomEvent === 'function'
  ) {
    mask |= HANDLER_LOAD;
  }
  if (typeof props.onAnimationEnd === 'function') mask |= HANDLER_ANIMATION;
  if (typeof props.onTransitionEnd === 'function') mask |= HANDLER_TRANSITION;
  if (
    typeof props.onRequestClose === 'function' ||
    typeof props.onDismiss === 'function' ||
    typeof props.onClose === 'function' ||
    typeof props.onCancel === 'function' ||
    typeof props.onToggle === 'function'
  ) {
    mask |= HANDLER_DISMISS;
  }
  return mask;
}

export function buildHandlerEntry(props) {
  return {
    onPress: props.onPress || props.onClick || null,
    onScroll: props.onScroll || null,
    onBind: props.onBind || null,
    onUnbind: props.onUnbind || null,
    onInput: props.onInput || null,
    onInputCapture: props.onInputCapture || null,
    onBeforeInput: props.onBeforeInput || null,
    onBeforeInputCapture: props.onBeforeInputCapture || null,
    onCompositionStart: props.onCompositionStart || null,
    onCompositionStartCapture: props.onCompositionStartCapture || null,
    onCompositionUpdate: props.onCompositionUpdate || null,
    onCompositionUpdateCapture: props.onCompositionUpdateCapture || null,
    onCompositionEnd: props.onCompositionEnd || null,
    onCompositionEndCapture: props.onCompositionEndCapture || null,
    onChangeText: props.onChangeText || null,
    onChange: props.onChange || null,
    onValueChange: props.onValueChange || null,
    onFocus: props.onFocus || null,
    onBlur: props.onBlur || null,
    onKeyDown: props.onKeyDown || null,
    onKeyDownCapture: props.onKeyDownCapture || null,
    onKeyUp: props.onKeyUp || null,
    onKeyUpCapture: props.onKeyUpCapture || null,
    onPointerDown: props.onPointerDown || null,
    onPointerMove: props.onPointerMove || null,
    onPointerUp: props.onPointerUp || null,
    onPointerCancel: props.onPointerCancel || null,
    onSubmit: props.onSubmit || props.onSubmitEditing || null,
    onLayout: props.onLayout || props.onParentLayout || null,
    onLoad: props.onLoad || null,
    onError: props.onError || null,
    onAnimationEnd: props.onAnimationEnd || null,
    onTransitionEnd: props.onTransitionEnd || null,
    onRequestClose: props.onRequestClose || props.onDismiss || null,
    onClose: props.onClose || null,
    onCancel: props.onCancel || null,
    onToggle: props.onToggle || null,
    onCustomEvent: props.onCustomEvent || null,
  };
}

export function registerHandlers(state, bn, handle, meta, props) {
  state.ensureKey(bn, handle, meta);
  // This reconciler sends its masks itself, without the core session that adds the bit.
  const button = standsForButton({ kind: meta.kind, props }) ? HANDLER_BUTTON : 0;
  const propMask = computeHandlerMask(props) | button;
  meta.propHandlerMask = propMask;
  const mask = propMask | computeRefListenerMask(meta);
  if (mask !== meta.handlerMask) {
    bn.handlers(handle, mask);
    meta.handlerMask = mask;
  }
  const layoutFn = typeof props.onLayout === 'function' ? props.onLayout : null;
  const parentLayoutFn = typeof props.onParentLayout === 'function' ? props.onParentLayout : null;
  if (layoutFn !== null) {
    meta.onLayout = layoutFn;
  } else if (meta.onLayout !== null) {
    meta.onLayout = null;
    meta.lastLayout = null;
  }
  if (parentLayoutFn !== null) {
    meta.onParentLayout = parentLayoutFn;
  } else if (meta.onParentLayout !== null) {
    meta.onParentLayout = null;
    meta.lastParentLayout = null;
  }
  if (layoutFn !== null || parentLayoutFn !== null) {
    state.layoutEntries.add(handle);
  } else {
    state.layoutEntries.delete(handle);
  }
  const hasCustomEvent = typeof props.onCustomEvent === 'function';
  if ((mask !== 0 || hasCustomEvent) && meta.key !== undefined) {
    state.handlersByKey.set(meta.key, buildHandlerEntry(props));
  } else if (meta.key !== undefined) {
    state.handlersByKey.delete(meta.key);
  }
}

export function unregisterHandlers(state, handle) {
  state.layoutEntries.delete(handle);
  state.parentOf.delete(handle);
  const meta = state.metaByHandle.get(handle);
  if (meta) {
    if (meta.refListeners) {
      for (const list of meta.refListeners.values()) list.clear();
      meta.refListeners = null;
    }
    meta.onLayout = null;
    meta.lastLayout = null;
    meta.onParentLayout = null;
    meta.lastParentLayout = null;
    if (meta.key !== undefined) {
      state.handlersByKey.delete(meta.key);
      state.handleByKey.delete(meta.key);
      meta.key = undefined;
    }
  }
}
