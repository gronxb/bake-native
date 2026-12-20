// Native-to-React event dispatch, capture/target/bubble propagation, and priority routing.

import { ContinuousEventPriority, DefaultEventPriority, DiscreteEventPriority } from 'react-reconciler/constants.js';
import { TAG_ID } from '@bake-native/core/host';
import { getDomElement } from './dom-element.js';
import {
  applyEventTargetMeta,
  buildEventPath,
  createSyntheticEvent,
  isCheckboxMeta,
  parseEventExtra,
  unpackListBindPayload,
} from './synthetic-event.js';

export function resolveDispatchPriority(evType) {
  if (evType === 'scroll' || evType === 'pointermove') return ContinuousEventPriority;
  if (evType === 'load' || evType === 'error' || evType === 'animationend' || evType === 'transitionend') {
    return DefaultEventPriority;
  }
  return DiscreteEventPriority;
}

export function invokeRefListeners(curMeta, capture, evType, ev, control) {
  if (!curMeta?.refListeners || control.immediateStopped) return false;
  let invoked = false;
  const suffix = capture ? 'capture' : '';
  const keys = evType === 'press' || evType === 'click' ? ['click' + suffix, 'press' + suffix] : [evType + suffix];
  for (let k = 0; k < keys.length; k++) {
    const set = curMeta.refListeners?.get(keys[k]);
    if (!set) continue;
    for (const fn of [...set]) {
      if (control.immediateStopped) break;
      if (typeof fn === 'function') fn.call(ev.currentTarget, ev);
      else if (fn && typeof fn.handleEvent === 'function') fn.handleEvent(ev);
      invoked = true;
    }
  }
  return invoked;
}

export function invokeCaptureOnEntry(entry, evType, ev) {
  if (evType === 'input' && entry.onInputCapture) {
    entry.onInputCapture(ev);
    return true;
  }
  if (evType === 'beforeinput' && entry.onBeforeInputCapture) {
    entry.onBeforeInputCapture(ev);
    return true;
  }
  if (evType === 'keydown' && entry.onKeyDownCapture) {
    entry.onKeyDownCapture(ev);
    return true;
  }
  if (evType === 'keyup' && entry.onKeyUpCapture) {
    entry.onKeyUpCapture(ev);
    return true;
  }
  if (evType === 'compositionstart' && entry.onCompositionStartCapture) {
    entry.onCompositionStartCapture(ev);
    return true;
  }
  if (evType === 'compositionupdate' && entry.onCompositionUpdateCapture) {
    entry.onCompositionUpdateCapture(ev);
    return true;
  }
  if (evType === 'compositionend' && entry.onCompositionEndCapture) {
    entry.onCompositionEndCapture(ev);
    return true;
  }
  return false;
}

export function invokeOnEntry(entry, evType, ev, ctx) {
  const { targetMeta, isCheckbox, isDialogDismiss, isPopoverDismiss, rawChangeVal, parsed, payload, extra } = ctx;
  let handled = false;
  if (evType === 'press' || evType === 'click') {
    if (entry.onPress) {
      entry.onPress(ev);
      handled = true;
    }
  } else if (evType === 'scroll') {
    if (entry.onScroll) {
      entry.onScroll(ev);
      handled = true;
    }
  } else if (evType === 'input') {
    if (entry.onChangeText) {
      entry.onChangeText(targetMeta ? targetMeta.value : String(extra ?? payload ?? ''));
      handled = true;
    }
    if (entry.onInput) {
      entry.onInput(ev);
      handled = true;
    }
    if (!isCheckbox && entry.onChange) {
      entry.onChange(ev);
      if (targetMeta) targetMeta.lastChangeDispatchedValue = targetMeta.value;
      handled = true;
    }
  } else if (evType === 'beforeinput') {
    if (entry.onBeforeInput) {
      entry.onBeforeInput(ev);
      handled = true;
    }
  } else if (evType === 'compositionstart') {
    if (entry.onCompositionStart) {
      entry.onCompositionStart(ev);
      handled = true;
    }
  } else if (evType === 'compositionupdate') {
    if (entry.onCompositionUpdate) {
      entry.onCompositionUpdate(ev);
      handled = true;
    }
  } else if (evType === 'compositionend') {
    if (entry.onCompositionEnd) {
      entry.onCompositionEnd(ev);
      handled = true;
    }
  } else if (evType === 'change') {
    if (entry.onValueChange) {
      const v =
        typeof rawChangeVal === 'number'
          ? rawChangeVal !== 0
          : isCheckbox
            ? Boolean(targetMeta?.checked)
            : rawChangeVal;
      entry.onValueChange(v);
      handled = true;
    }
    if (entry.onChange) {
      if (isCheckbox || !targetMeta || targetMeta.lastChangeDispatchedValue !== targetMeta.value) {
        entry.onChange(ev);
        if (targetMeta) targetMeta.lastChangeDispatchedValue = targetMeta.value;
      }
      handled = true;
    }
  } else if (evType === 'focus') {
    if (entry.onFocus) {
      entry.onFocus(ev);
      handled = true;
    }
  } else if (evType === 'blur') {
    if (entry.onBlur) {
      entry.onBlur(ev);
      handled = true;
    }
  } else if (evType === 'keydown') {
    if (entry.onKeyDown) {
      entry.onKeyDown(ev);
      handled = true;
    }
  } else if (evType === 'keyup') {
    if (entry.onKeyUp) {
      entry.onKeyUp(ev);
      handled = true;
    }
  } else if (evType === 'submit') {
    if (entry.onSubmit) {
      entry.onSubmit(ev);
      handled = true;
    }
  } else if (evType === 'pointerdown') {
    if (entry.onPointerDown) {
      entry.onPointerDown(ev);
      handled = true;
    }
  } else if (evType === 'pointermove') {
    if (entry.onPointerMove) {
      entry.onPointerMove(ev);
      handled = true;
    }
  } else if (evType === 'pointerup') {
    if (entry.onPointerUp) {
      entry.onPointerUp(ev);
      handled = true;
    }
  } else if (evType === 'pointercancel') {
    if (entry.onPointerCancel) {
      entry.onPointerCancel(ev);
      handled = true;
    }
  } else if (evType === 'toggle') {
    if (entry.onToggle) {
      entry.onToggle(ev);
      handled = true;
    }
  } else if (evType === 'close') {
    if (entry.onClose) {
      entry.onClose(ev);
      handled = true;
    }
  } else if (evType === 'cancel') {
    if (entry.onCancel) {
      entry.onCancel(ev);
      handled = true;
    }
  } else if (evType === 'dismiss') {
    if (isDialogDismiss) {
      if (entry.onClose) {
        entry.onClose(ev);
        handled = true;
      }
    } else if (isPopoverDismiss) {
      if (entry.onToggle) {
        entry.onToggle(ev);
        handled = true;
      }
    } else {
      if (entry.onRequestClose) {
        entry.onRequestClose(ev);
        handled = true;
      }
      if (entry.onClose) {
        entry.onClose(ev);
        handled = true;
      }
    }
  } else if (evType === 'load') {
    if (entry.onLoad) {
      entry.onLoad(ev);
      handled = true;
    } else if (entry.onCustomEvent) {
      ev.detail = parsed ?? (extra !== undefined ? extra : null);
      entry.onCustomEvent(ev);
      handled = true;
    }
  } else if (evType === 'error') {
    if (entry.onError) {
      entry.onError(ev);
      handled = true;
    } else if (entry.onCustomEvent) {
      ev.detail = parsed ?? (extra !== undefined ? extra : null);
      entry.onCustomEvent(ev);
      handled = true;
    }
  } else if (evType === 'animationend') {
    if (entry.onAnimationEnd) {
      entry.onAnimationEnd(ev);
      handled = true;
    }
  } else if (evType === 'transitionend') {
    if (entry.onTransitionEnd) {
      entry.onTransitionEnd(ev);
      handled = true;
    }
  } else if (entry.onCustomEvent) {
    entry.onCustomEvent(ev);
    handled = true;
  }
  return handled;
}

export function createDispatcher({ state, domContext, getPriority, setPriority, flushSyncWork, flushLayoutListeners }) {
  return function dispatch(key, type, payload, extra) {
    const rawType = String(type || '');
    const evType = rawType.toLowerCase();

    if ((evType === 'resize' || evType === 'layout') && key === 0) {
      flushLayoutListeners(true);
      return 1;
    }

    const parsed = parseEventExtra(extra);

    let targetHandle = state.handleByKey.get(key) || null;
    if (
      (evType === 'pointermove' || evType === 'pointerup' || evType === 'pointercancel') &&
      parsed &&
      parsed.pointerId != null
    ) {
      const capHandle = state.capturedPointers.get(parsed.pointerId);
      if (capHandle) targetHandle = capHandle;
      if (evType === 'pointerup' || evType === 'pointercancel') {
        state.capturedPointers.delete(parsed.pointerId);
      }
    }

    const directEntry = state.handlersByKey.get(key);
    if (!targetHandle && !directEntry) return 0;

    const prevPriority = getPriority();
    try {
      // Native list slot bind/unbind
      if (evType === 'bind') {
        const entry =
          (targetHandle ? state.handlersByKey.get(state.metaByHandle.get(targetHandle)?.key) : null) || directEntry;
        if (!entry?.onBind) return 0;
        const { slotIdx, rowPos } = unpackListBindPayload(payload);
        setPriority(ContinuousEventPriority);
        flushSyncWork(() => entry.onBind(slotIdx, rowPos));
        return 1;
      }
      if (evType === 'unbind') {
        const entry =
          (targetHandle ? state.handlersByKey.get(state.metaByHandle.get(targetHandle)?.key) : null) || directEntry;
        if (!entry?.onUnbind) return 0;
        entry.onUnbind(payload);
        return 1;
      }
      if (evType === 'layout') {
        const entry =
          (targetHandle ? state.handlersByKey.get(state.metaByHandle.get(targetHandle)?.key) : null) || directEntry;
        if (!entry?.onLayout) return 0;
        const layout = parsed || {};
        setPriority(DefaultEventPriority);
        flushSyncWork(() => entry.onLayout({ ...layout, nativeEvent: { layout } }));
        return 1;
      }

      const targetMeta = targetHandle ? state.getMeta(targetHandle) : null;
      const targetEl = targetHandle ? getDomElement(targetHandle, domContext) : null;
      const isCheckbox = isCheckboxMeta(targetMeta);
      const isInputJson =
        evType === 'input' &&
        parsed !== null &&
        typeof parsed === 'object' &&
        !Array.isArray(parsed) &&
        'value' in parsed;
      const isCompositionEvent =
        evType === 'compositionstart' || evType === 'compositionupdate' || evType === 'compositionend';
      const isDialogDismiss = evType === 'dismiss' && targetMeta?.kind === TAG_ID.Modal;
      const isPopoverDismiss =
        evType === 'dismiss' &&
        !isDialogDismiss &&
        Boolean(targetMeta?.popoverOpen || targetMeta?.attrs?.has('popover'));

      const metaDetails = applyEventTargetMeta({
        evType,
        targetMeta,
        isCheckbox,
        isInputJson,
        isDialogDismiss,
        isPopoverDismiss,
        parsed,
        payload,
        extra,
      });

      const path = buildEventPath(targetHandle, evType, state.parentOf);
      const { ev, control } = createSyntheticEvent({
        rawType,
        evType,
        targetEl,
        targetMeta,
        isCheckbox,
        isInputJson,
        isCompositionEvent,
        isDialogDismiss,
        isPopoverDismiss,
        parsed,
        payload,
        extra,
        metaDetails,
      });

      setPriority(resolveDispatchPriority(evType));

      let handled = false;
      const invokeCtx = {
        targetMeta,
        isCheckbox,
        isDialogDismiss: isDialogDismiss && !directEntry?.onRequestClose,
        isPopoverDismiss,
        rawChangeVal: metaDetails.rawChangeVal,
        parsed,
        payload,
        extra,
      };

      try {
        flushSyncWork(() => {
          if (path.length > 0) {
            // Capture phase (ancestors top-down)
            for (let i = path.length - 1; i >= 1; i--) {
              if (control.propagationStopped) break;
              const cur = path[i];
              const curMeta = state.metaByHandle.get(cur);
              const curKey = curMeta?.key;
              const entry = curKey !== undefined ? state.handlersByKey.get(curKey) : undefined;
              const hasRef = Boolean(curMeta?.refListeners);
              if (!entry && !hasRef) continue;
              ev.currentTarget = getDomElement(cur, domContext);
              ev.eventPhase = 1;
              if (entry && invokeCaptureOnEntry(entry, evType, ev)) handled = true;
              if (hasRef && invokeRefListeners(curMeta, true, evType, ev, control)) handled = true;
            }
            // Target & Bubble phases (bottom-up)
            for (let i = 0; i < path.length; i++) {
              if (control.propagationStopped) break;
              const cur = path[i];
              const curMeta = state.metaByHandle.get(cur);
              const curKey = curMeta?.key;
              const entry = curKey !== undefined ? state.handlersByKey.get(curKey) : undefined;
              const hasRef = Boolean(curMeta?.refListeners);
              if (!entry && !hasRef) continue;
              ev.currentTarget = getDomElement(cur, domContext);
              ev.eventPhase = i === 0 ? 2 : 3;
              if (i === 0) {
                if (entry && invokeCaptureOnEntry(entry, evType, ev)) handled = true;
                if (hasRef && invokeRefListeners(curMeta, true, evType, ev, control)) handled = true;
              }
              if (!control.propagationStopped) {
                if (entry && invokeOnEntry(entry, evType, ev, invokeCtx)) handled = true;
                if (hasRef && invokeRefListeners(curMeta, false, evType, ev, control)) handled = true;
              }
            }
          } else if (directEntry) {
            if (invokeCaptureOnEntry(directEntry, evType, ev)) handled = true;
            if (!control.propagationStopped && invokeOnEntry(directEntry, evType, ev, invokeCtx)) handled = true;
          }
        });
      } finally {
        ev.currentTarget = null;
        ev.eventPhase = 0;
      }

      return (handled ? 1 : 0) | (control.defaultPrevented ? 2 : 0);
    } finally {
      setPriority(prevPriority);
    }
  };
}
