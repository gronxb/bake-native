// Pure event payload parsing, target metadata transitions, ancestor path building, and synthetic event creation.

import { CUSTOM_TYPE, TAG_ID } from '@bake-native/core/host';
import { BUBBLING_EVENTS } from './constants.js';

export function parseEventExtra(extra) {
  if (extra !== null && typeof extra === 'object') {
    return extra;
  }
  if (typeof extra === 'string' && extra.length > 0 && extra[0] === '{') {
    try {
      return JSON.parse(extra);
    } catch {}
  }
  return null;
}

export function unpackListBindPayload(payload) {
  const slotIdx = Math.floor(payload / 16777216);
  const rowPos = payload - slotIdx * 16777216;
  return { slotIdx, rowPos };
}

export function isCheckboxMeta(targetMeta) {
  return (
    targetMeta != null &&
    (targetMeta.kind === TAG_ID.Switch ||
      targetMeta.customType === CUSTOM_TYPE.Checkbox ||
      targetMeta.customType === CUSTOM_TYPE.Radio)
  );
}

export function resolveKeyEventDetails(parsed, payload, extra) {
  const keyStr =
    parsed && typeof parsed.key === 'string'
      ? parsed.key
      : !parsed && extra !== undefined && extra !== null
        ? String(extra)
        : String(payload ?? '');
  const codeStr = parsed && typeof parsed.code === 'string' ? parsed.code : keyStr;
  const keyCodeNum =
    parsed && typeof parsed.keyCode === 'number'
      ? parsed.keyCode
      : typeof payload === 'number' && payload > 0
        ? payload
        : keyStr === 'Enter'
          ? 13
          : keyStr === 'Escape'
            ? 27
            : keyStr === 'Tab'
              ? 9
              : keyStr === 'Backspace'
                ? 8
                : keyStr.length === 1
                  ? keyStr.charCodeAt(0)
                  : 0;
  return { keyStr, codeStr, keyCodeNum };
}

export function applyEventTargetMeta({
  evType,
  targetMeta,
  isCheckbox,
  isInputJson,
  isDialogDismiss,
  parsed,
  payload,
  extra,
}) {
  let keyStr = '';
  let codeStr = '';
  let keyCodeNum = 0;
  let toggleNewState;
  let toggleOldState;
  let rawChangeVal;

  if (evType === 'input') {
    const text = isInputJson
      ? String(parsed.value ?? '')
      : extra !== undefined && extra !== null
        ? String(extra)
        : String(payload ?? '');
    if (targetMeta) targetMeta.value = text;
  } else if (evType === 'beforeinput') {
    if (parsed && typeof parsed.value === 'string' && targetMeta) {
      targetMeta.value = parsed.value;
    }
  } else if (evType === 'change') {
    rawChangeVal =
      parsed && parsed.value !== undefined ? parsed.value : extra !== undefined && extra !== null ? extra : payload;
    if (isCheckbox) {
      const chk =
        typeof rawChangeVal === 'boolean'
          ? rawChangeVal
          : typeof rawChangeVal === 'number'
            ? rawChangeVal !== 0
            : rawChangeVal !== 'false' && rawChangeVal !== '0' && Boolean(rawChangeVal);
      if (targetMeta) targetMeta.checked = chk;
    } else {
      const strVal = rawChangeVal !== undefined && rawChangeVal !== null ? String(rawChangeVal) : '';
      if (targetMeta) {
        targetMeta.value = strVal;
        targetMeta.checked = Boolean(rawChangeVal && rawChangeVal !== 'false' && rawChangeVal !== '0');
      }
    }
  } else if (evType === 'keydown' || evType === 'keyup') {
    if (parsed && parsed.value !== undefined && targetMeta) {
      targetMeta.value = String(parsed.value);
    }
    const keyDetails = resolveKeyEventDetails(parsed, payload, extra);
    keyStr = keyDetails.keyStr;
    codeStr = keyDetails.codeStr;
    keyCodeNum = keyDetails.keyCodeNum;
  } else if (evType === 'submit') {
    if (targetMeta) {
      if (parsed && parsed.value !== undefined) {
        targetMeta.value = String(parsed.value);
      } else if (typeof extra === 'string' && !parsed) {
        targetMeta.value = extra;
      }
    }
  } else if (evType === 'scroll') {
    const sy = parsed && parsed.y !== undefined ? Number(parsed.y) : typeof payload === 'number' ? payload : 0;
    const sx = parsed && parsed.x !== undefined ? Number(parsed.x) : 0;
    if (targetMeta) {
      targetMeta.scrollTop = sy;
      targetMeta.scrollLeft = sx;
    }
  } else if (evType === 'toggle' || evType === 'dismiss') {
    toggleNewState = parsed?.newState;
    toggleOldState = parsed?.oldState;
    if (evType === 'dismiss') {
      if (isDialogDismiss && targetMeta) {
        targetMeta.modalOpen = false;
        targetMeta.attrs.delete('open');
      } else {
        if (toggleNewState === undefined) toggleNewState = 'closed';
        if (toggleOldState === undefined) toggleOldState = 'open';
        if (targetMeta) targetMeta.popoverOpen = false;
      }
    } else {
      if (toggleNewState === undefined) {
        const trimmed = typeof extra === 'string' ? extra.trim() : '';
        toggleNewState =
          trimmed === 'open' || trimmed === 'closed' ? trimmed : targetMeta?.popoverOpen ? 'closed' : 'open';
      }
      if (toggleOldState === undefined) {
        toggleOldState = toggleNewState === 'open' ? 'closed' : 'open';
      }
      if (targetMeta) targetMeta.popoverOpen = toggleNewState === 'open';
    }
  }

  return { keyStr, codeStr, keyCodeNum, toggleNewState, toggleOldState, rawChangeVal };
}

export function buildEventPath(targetHandle, evType, parentOf) {
  const path = [];
  if (targetHandle) {
    path.push(targetHandle);
    if (BUBBLING_EVENTS.has(evType)) {
      let cur = parentOf.get(targetHandle);
      while (cur) {
        path.push(cur);
        cur = parentOf.get(cur);
      }
    }
  }
  return path;
}

export function resolveEventCancelable(evType, resolvedType, isCompositionEvent, parsed) {
  if (evType === 'keydown') return true;
  if (
    evType === 'keyup' ||
    evType === 'input' ||
    isCompositionEvent ||
    resolvedType === 'close' ||
    resolvedType === 'toggle'
  ) {
    return false;
  }
  if (evType === 'beforeinput') return parsed?.cancelable !== false;
  if (evType === 'cancel') return true;
  return parsed?.cancelable !== undefined ? Boolean(parsed.cancelable) : true;
}

export function createSyntheticEvent({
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
  now = Date.now,
}) {
  const control = {
    propagationStopped: false,
    immediateStopped: false,
    defaultPrevented: false,
  };
  const timeStamp = parsed && typeof parsed.timeStamp === 'number' ? parsed.timeStamp : now();
  const resolvedType = evType === 'press' ? 'click' : isDialogDismiss ? 'close' : isPopoverDismiss ? 'toggle' : evType;
  const cancelable = resolveEventCancelable(evType, resolvedType, isCompositionEvent, parsed);

  const ev = {
    type: resolvedType,
    target: targetEl,
    currentTarget: targetEl,
    bubbles: BUBBLING_EVENTS.has(evType),
    cancelable,
    eventPhase: 2,
    timeStamp,
    get defaultPrevented() {
      return control.defaultPrevented;
    },
    preventDefault() {
      if (ev.cancelable !== false) control.defaultPrevented = true;
    },
    stopPropagation() {
      control.propagationStopped = true;
    },
    stopImmediatePropagation() {
      control.propagationStopped = true;
      control.immediateStopped = true;
    },
    persist() {},
    nativeEvent: {},
  };

  const { keyStr, codeStr, keyCodeNum, toggleNewState, toggleOldState, rawChangeVal } = metaDetails;

  if (evType === 'press' || evType === 'click') {
    ev.nativeEvent = { payload };
  } else if (evType === 'scroll') {
    const sx = targetMeta?.scrollLeft ?? 0;
    const sy = targetMeta?.scrollTop ?? 0;
    ev.scrollLeft = sx;
    ev.scrollTop = sy;
    ev.nativeEvent = { contentOffset: { x: sx, y: sy } };
  } else if (evType === 'input') {
    const text = targetMeta ? targetMeta.value : String(extra ?? payload ?? '');
    if (isInputJson && 'inputType' in parsed) {
      const inputType = parsed.inputType ?? '';
      const data = parsed.data === undefined ? null : parsed.data;
      const isComposing = Boolean(parsed.isComposing);
      ev.inputType = inputType;
      ev.data = data;
      ev.isComposing = isComposing;
      ev.nativeEvent = { text, inputType, data, isComposing };
    } else {
      ev.nativeEvent = { text };
    }
  } else if (evType === 'beforeinput') {
    const inputType = parsed?.inputType ?? '';
    const data = parsed && 'data' in parsed ? parsed.data : null;
    const isComposing = Boolean(parsed?.isComposing);
    ev.inputType = inputType;
    ev.data = data;
    ev.isComposing = isComposing;
    ev.nativeEvent = { ...(parsed || {}), inputType, data, isComposing };
  } else if (isCompositionEvent) {
    const compData =
      parsed && 'data' in parsed ? String(parsed.data ?? '') : !parsed && typeof extra === 'string' ? extra : '';
    ev.data = compData;
    ev.nativeEvent = { ...(parsed || {}), data: compData };
  } else if (evType === 'change') {
    const val = isCheckbox ? Boolean(targetMeta?.checked) : targetMeta ? targetMeta.value : rawChangeVal;
    ev.nativeEvent = { value: val, checked: Boolean(targetMeta?.checked) };
  } else if (evType === 'submit') {
    ev.nativeEvent = { text: targetMeta ? targetMeta.value : String(extra ?? '') };
  } else if (evType === 'keydown' || evType === 'keyup') {
    const whichNum = parsed && typeof parsed.which === 'number' ? parsed.which : keyCodeNum;
    const isComposing = Boolean(parsed?.isComposing);
    const repeat = Boolean(parsed?.repeat);
    const shiftKey = Boolean(parsed?.shiftKey);
    const ctrlKey = Boolean(parsed?.ctrlKey);
    const altKey = Boolean(parsed?.altKey);
    const metaKey = Boolean(parsed?.metaKey);
    ev.key = keyStr;
    ev.code = codeStr;
    ev.keyCode = keyCodeNum;
    ev.which = whichNum;
    ev.isComposing = isComposing;
    ev.repeat = repeat;
    ev.shiftKey = shiftKey;
    ev.ctrlKey = ctrlKey;
    ev.altKey = altKey;
    ev.metaKey = metaKey;
    ev.nativeEvent = {
      ...(parsed || {}),
      key: keyStr,
      code: codeStr,
      keyCode: keyCodeNum,
      which: whichNum,
      isComposing,
      repeat,
      shiftKey,
      ctrlKey,
      altKey,
      metaKey,
    };
  } else if (
    evType === 'pointerdown' ||
    evType === 'pointermove' ||
    evType === 'pointerup' ||
    evType === 'pointercancel'
  ) {
    if (parsed) Object.assign(ev, parsed);
    ev.type = evType;
    ev.target = targetEl;
    ev.currentTarget = targetEl;
    ev.timeStamp = timeStamp;
    ev.nativeEvent = parsed || {};
  } else if (evType === 'toggle' || (evType === 'dismiss' && !isDialogDismiss)) {
    ev.newState = toggleNewState;
    ev.oldState = toggleOldState;
    ev.nativeEvent = { ...(parsed || {}), newState: toggleNewState, oldState: toggleOldState };
  } else if (evType === 'error') {
    ev.nativeEvent = { error: String(extra ?? '') };
  } else if (evType === 'animationend') {
    const animationName =
      parsed && typeof parsed.animationName === 'string'
        ? parsed.animationName
        : typeof extra === 'string' && !parsed
          ? extra
          : '';
    const elapsedTime =
      parsed && typeof parsed.elapsedTime === 'number'
        ? parsed.elapsedTime
        : typeof payload === 'number'
          ? payload / 1000
          : 0;
    ev.animationName = animationName;
    ev.elapsedTime = elapsedTime;
    ev.nativeEvent = { ...(parsed || {}), animationName, elapsedTime };
  } else if (evType === 'transitionend') {
    const propertyName =
      parsed && typeof parsed.propertyName === 'string'
        ? parsed.propertyName
        : typeof extra === 'string' && !parsed
          ? extra
          : '';
    const elapsedTime =
      parsed && typeof parsed.elapsedTime === 'number'
        ? parsed.elapsedTime
        : typeof payload === 'number'
          ? payload / 1000
          : 0;
    ev.propertyName = propertyName;
    ev.elapsedTime = elapsedTime;
    ev.nativeEvent = { ...(parsed || {}), propertyName, elapsedTime };
  } else {
    ev.type = rawType || evType;
    ev.detail = parsed ?? (extra !== undefined ? extra : null);
    ev.nativeEvent = parsed ?? { payload: extra !== undefined ? extra : payload };
  }

  return { ev, control };
}
