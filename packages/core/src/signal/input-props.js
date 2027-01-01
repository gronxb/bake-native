import { CUSTOM_TYPE, TAG_ID } from './tags.js';
import { setWritableProp, syncTargetValue } from './element-props.js';
import { givesSwiftUiProp, sendSwiftUiTree } from './swift-ui.js';

export function isTextFieldRec(rec) {
  return rec.kind === TAG_ID.TextInput;
}

export function isCheckableRec(rec) {
  return rec?.customTypeId === CUSTOM_TYPE.Checkbox || rec?.customTypeId === CUSTOM_TYPE.Radio;
}

export function isValueControl(rec) {
  return (
    isTextFieldRec(rec) ||
    rec.kind === TAG_ID.Slider ||
    (rec.customTypeId >= CUSTOM_TYPE.Checkbox && rec.customTypeId <= CUSTOM_TYPE.Color)
  );
}

export function isToggleableRec(rec) {
  return isCheckableRec(rec) || rec?.kind === TAG_ID.Switch;
}

/** Resolves pre-click and post-pre-activation `checked` state for a checkable/toggleable `press`/`click`. */
export function resolveCheckableClickState(rec, parsedPayload) {
  const propChecked = rec.props?.checked ?? rec.props?.isOn;
  const prevChecked = Boolean(propChecked ?? rec.lastChecked ?? rec.props?.defaultChecked);
  const kind = rec.customTypeId;
  const nextChecked =
    typeof parsedPayload?.checked === 'boolean'
      ? parsedPayload.checked
      : kind === CUSTOM_TYPE.Radio
        ? true
        : !prevChecked;
  return { prevChecked, nextChecked };
}

/** Reverts checkable/toggleable JS state on `defaultPrevented`, honoring synchronous controlled updates. */
export function revertCheckableClick(targetRec, targetEl, toggleClick, setWritableProp) {
  const propChecked = targetRec.props?.checked ?? targetRec.props?.isOn;
  const restored = propChecked !== undefined ? Boolean(propChecked) : toggleClick.prevChecked;
  targetRec.lastChecked = restored;
  if (targetEl) setWritableProp(targetEl, 'checked', restored);
}

/**
 * Syncs an uncontrolled checkbox/radio `change` back to `bake-core` (`checked` attr for `:checked`
 * styling and accessibility) and unchecks connected uncontrolled sibling radios in the same named group.
 */
export function syncUncontrolledCheckableChange(
  bn,
  targetRec,
  chk,
  nodes,
  elementFn,
  isConnectedToRoot,
  setWritableProp,
  scheduleDirectCommit,
) {
  let mutated = false;
  if (targetRec.props?.checked == null && targetRec.handle && typeof bn.attr === 'function') {
    bn.attr(targetRec.handle, 'checked', chk ? 'true' : null);
    mutated = true;
  }
  const kind = targetRec.customTypeId;
  const name = targetRec.props?.name;
  if (kind === CUSTOM_TYPE.Radio && chk && typeof name === 'string' && name.length > 0) {
    for (const other of nodes.values()) {
      if (other === targetRec || other.destroyed || other.customTypeId !== CUSTOM_TYPE.Radio) continue;
      if (other.props?.name !== name || other.props?.checked != null) continue;
      if (!isConnectedToRoot(other)) continue;
      const wasOtherChecked = Boolean(other.lastChecked ?? other.props?.defaultChecked);
      if (!wasOtherChecked) continue;
      other.lastChecked = false;
      const otherEl = typeof elementFn === 'function' ? elementFn(other.id) : null;
      if (otherEl) setWritableProp(otherEl, 'checked', false);
      if (other.handle && typeof bn.attr === 'function') {
        bn.attr(other.handle, 'checked', null);
      }
      mutated = true;
    }
  }
  if (mutated && typeof scheduleDirectCommit === 'function') scheduleDirectCommit();
}

/**
 * Controlled checkable inputs: after `change` listeners run, if `props.checked` was not updated
 * to match the native toggle, restore `lastChecked`, `target.checked`, and native `checked` attr.
 */
function restoreControlledCheckable(bn, targetRec, targetEl, type, scheduleDirectCommit) {
  if (type !== 'change' || targetRec.destroyed || !isCheckableRec(targetRec)) return;
  if (targetRec.props?.checked === undefined) return;
  const controlled = Boolean(targetRec.props.checked);
  if (targetRec.lastChecked === controlled) return;
  targetRec.lastChecked = controlled;
  if (targetEl) setWritableProp(targetEl, 'checked', controlled);
  if (targetRec.handle && typeof bn.attr === 'function') {
    bn.attr(targetRec.handle, 'checked', controlled ? 'true' : null);
  }
  if (typeof scheduleDirectCommit === 'function') scheduleDirectCommit();
}

/** The value events of SwiftUI controls that go back, and the prop that holds the value. */
const SWIFT_UI_VALUES = { isonchange: 'isOn', selectionchange: 'selection' };

/**
 * Controlled SwiftUI controls: after the listeners of a value change have run, a value that `props` does not have goes
 * back. A value that the app does not give belongs to the control. No commit sends the host an equal tree, so it gets
 * one here, unless a commit of a listener has told it already, or a listener has removed the control or its host.
 *
 * A host of version 0.13.0 does not number its changes. It gets no tree: it would drop every value that waits, also
 * the text of a field beside the control.
 */
export function restoreControlledSwiftUi(bn, host, target, eventPayload, scheduleDirectCommit) {
  const key = SWIFT_UI_VALUES[String(eventPayload?.event).toLowerCase()];
  if (!key || !(eventPayload.change > 0) || !host?.handle || host.swiftUiTold) return;
  if (host.destroyed || target.destroyed || target.subtreeRoot !== host) return;
  const controlled = target.props?.[key];
  if (!givesSwiftUiProp(target.type, key, controlled) || controlled === eventPayload.payload?.[key]) return;
  sendSwiftUiTree(bn, host);
  if (typeof scheduleDirectCommit === 'function') scheduleDirectCommit();
}

/** Computes label-forwarded checkable activation state before firing the synthetic `click`. */
export function planLabelCheckableActivation(control) {
  if (!isCheckableRec(control)) return { isCheckable: false, willToggle: false, next: 0 };
  const kind = control.customTypeId;
  const wasChecked = Boolean(control.props?.checked ?? control.lastChecked ?? control.props?.defaultChecked);
  const willToggle = kind === CUSTOM_TYPE.Checkbox || !wasChecked;
  const next = willToggle ? (wasChecked ? 0 : 1) : wasChecked ? 1 : 0;
  return { isCheckable: true, willToggle, next };
}

function inferKeyboardType(props) {
  if (props.keyboardType) return String(props.keyboardType);
  const mode = String(props.inputMode ?? props.inputmode ?? props.type ?? '').toLowerCase();
  if (mode === 'email') return 'email-address';
  if (mode === 'numeric' || mode === 'number') return 'number-pad';
  if (mode === 'decimal') return 'decimal-pad';
  if (mode === 'tel') return 'phone-pad';
  if (mode === 'url') return 'url';
  return undefined;
}

export function applyInputPropsPayload(bn, rec, props, isInitial) {
  const h = rec.handle;
  if (!h) return;
  const inputType = String(props.type || '').toLowerCase();
  if (rec.kind === TAG_ID.Slider) {
    const min = props.min !== undefined ? Number(props.min) : 0;
    const max = props.max !== undefined ? Number(props.max) : 1;
    const rawVal =
      props.value !== undefined
        ? props.value
        : isInitial && props.defaultValue !== undefined
          ? props.defaultValue
          : undefined;
    const value = rawVal !== undefined ? Number(rawVal) : min;
    if (typeof bn.attr === 'function') {
      bn.attr(h, 'type', 'range');
      bn.attr(h, 'min', String(min));
      bn.attr(h, 'max', String(max));
      if (props.step !== undefined) bn.attr(h, 'step', String(props.step));
      bn.attr(h, 'value', String(value));
    }
    const payload = { min, max, value };
    if (props.step !== undefined) payload.step = Number(props.step);
    const json = JSON.stringify(payload);
    if (json !== rec.lastInputPayload && typeof bn.customPayload === 'function') {
      bn.customPayload(h, json);
      rec.lastInputPayload = json;
    }
    return;
  }

  if (!isTextFieldRec(rec)) return;

  // Apply defaultValue as initial value when value/text is undefined
  if (isInitial && props.value === undefined && props.text === undefined && props.defaultValue !== undefined) {
    if (typeof bn.attr === 'function') bn.attr(h, 'value', String(props.defaultValue));
    rec.lastValue = String(props.defaultValue);
  } else if (props.value !== undefined) {
    rec.lastValue = String(props.value);
  } else if (props.text !== undefined) {
    rec.lastValue = String(props.text);
  }

  const secure = Boolean(props.secureTextEntry || inputType === 'password');
  if (secure && typeof bn.attr === 'function') {
    bn.attr(h, 'secureTextEntry', 'true');
  }

  const payload = {};
  const multiline = Boolean(props.multiline);
  if (multiline || props.multiline != null || rec.multiline) payload.multiline = multiline;
  if (multiline !== Boolean(rec.multiline)) {
    bn.attr?.(h, 'multiline', multiline ? 'true' : null);
    rec.multiline = multiline;
  }
  if (props.placeholder !== undefined) payload.placeholder = String(props.placeholder);
  if (props.value !== undefined) payload.value = String(props.value);
  else if (props.text !== undefined) payload.value = String(props.text);
  else if (isInitial && props.defaultValue !== undefined) payload.value = String(props.defaultValue);
  if (props.defaultValue !== undefined) payload.defaultValue = String(props.defaultValue);
  if (secure || props.secureTextEntry !== undefined) payload.secureTextEntry = secure;
  if (props.type !== undefined) payload.type = String(props.type);
  if (props.min !== undefined) payload.min = props.min;
  if (props.max !== undefined) payload.max = props.max;
  if (props.step !== undefined) payload.step = props.step;
  if (props.readOnly !== undefined) payload.readOnly = Boolean(props.readOnly);
  if (props.maxLength !== undefined) payload.maxLength = Number(props.maxLength);
  const inputMode = props.inputMode ?? props.inputmode;
  const enterKeyHint = props.enterKeyHint ?? props.enterkeyhint;
  const autoCapitalize = props.autoCapitalize ?? props.autocapitalize;
  const autoCorrect = props.autoCorrect ?? props.autocorrect;
  const spellCheck = props.spellCheck ?? props.spellcheck;
  const autoComplete = props.autoComplete ?? props.autocomplete;

  if (inputMode !== undefined) payload.inputMode = String(inputMode);
  if (enterKeyHint !== undefined) payload.enterKeyHint = String(enterKeyHint);
  const kb = inferKeyboardType(props);
  if (kb !== undefined) payload.keyboardType = kb;
  if (props['data-bake-keyboard'] !== undefined) payload.bakeKeyboard = String(props['data-bake-keyboard']);
  if (autoCapitalize !== undefined) payload.autoCapitalize = String(autoCapitalize);
  if (autoCorrect !== undefined) payload.autoCorrect = autoCorrect;
  if (spellCheck !== undefined) payload.spellCheck = spellCheck === 'false' ? false : Boolean(spellCheck);
  if (autoComplete !== undefined) payload.autoComplete = String(autoComplete);
  const retKey = props.returnKeyType ?? enterKeyHint;
  if (retKey !== undefined) payload.returnKeyType = String(retKey);

  if (Object.keys(payload).length > 0 && typeof bn.customPayload === 'function') {
    const json = JSON.stringify(payload);
    if (json !== rec.lastInputPayload) {
      bn.customPayload(h, json);
      rec.lastInputPayload = json;
    }
  }
}

/**
 * Controlled text inputs: if onChange rejected or transformed the input without changing
 * props.value (e.g. numeric clamping or max-length slicing), snap the native control back
 * to the controlled prop value (matching React DOM's restoreControlledState).
 * Preserves active non-ASCII IME composition (Hangul/CJK syllables) until `compositionend`
 * while still snapping back ASCII/digit edits even when Gboard attaches a composing span.
 */
function restoreControlledTextInput(bn, targetRec, targetEl, type, inputMetaObj, scheduleDirectCommit) {
  if ((type !== 'input' && type !== 'compositionend') || targetRec.destroyed) return;
  const composingSample = inputMetaObj?.data ? String(inputMetaObj.data) : String(targetRec.lastValue ?? '');
  if (type === 'input' && Boolean(inputMetaObj?.isComposing) && /[^\x00-\x7F]/.test(composingSample)) return;
  const p = targetRec.props;
  const isControlledText = isTextFieldRec(targetRec) && (p?.value !== undefined || p?.text !== undefined);
  if (!isControlledText) return;
  const controlled = p.value !== undefined ? String(p.value) : String(p.text);
  if (targetRec.lastValue === controlled) return;
  targetRec.lastValue = controlled;
  targetRec.controlValue = controlled;
  if (targetEl) syncTargetValue(targetEl, controlled);
  if (targetRec.handle && typeof bn.attr === 'function') {
    bn.attr(targetRec.handle, 'value', controlled);
    if (targetRec.attrs?.has('value')) targetRec.attrs.set('value', controlled);
  }
  targetRec.lastInputPayload = '';
  applyInputPropsPayload(bn, targetRec, p, false);
  if (typeof scheduleDirectCommit === 'function') scheduleDirectCommit();
}

/** Both restores, after the listeners of an event. `thrown`: a listener threw, and its error wins over one in here. */
export function restoreControlled(bn, targetRec, targetEl, type, inputMetaObj, scheduleDirectCommit, thrown = false) {
  try {
    restoreControlledTextInput(bn, targetRec, targetEl, type, inputMetaObj, scheduleDirectCommit);
    restoreControlledCheckable(bn, targetRec, targetEl, type, scheduleDirectCommit);
  } catch (error) {
    if (!thrown) throw error;
    console.error(error);
  }
}
