// Input types that are not text fields: no caret, no soft keyboard.
const NON_TEXT_INPUT_TYPES = new Set([
  'checkbox',
  'radio',
  'range',
  'button',
  'submit',
  'reset',
  'hidden',
  'file',
  'color',
  'image',
]);

/** A text field (input of a text type, textarea, TextInput): a node the soft keyboard edits. */
export function isTextFieldRec(rec) {
  const t = rec.type;
  if (t === 'textarea' || t === 'TextInput' || t === 'bake-textinput') return true;
  return t === 'input' && !NON_TEXT_INPUT_TYPES.has(String(rec.props?.type || '').toLowerCase());
}

/** Whether a node record is a native checkbox or radio `<input>`. */
export function isCheckableRec(rec) {
  const kind = String(rec?.props?.type || '').toLowerCase();
  return rec?.type === 'input' && (kind === 'checkbox' || kind === 'radio');
}

/** Whether a node record is a boolean toggle control (checkbox, radio, or Switch). */
export function isToggleableRec(rec) {
  return isCheckableRec(rec) || rec?.type === 'Switch' || rec?.type === 'bake-switch' || rec?.type === 'swiftui-toggle';
}

/** Resolves pre-click and post-pre-activation `checked` state for a checkable/toggleable `press`/`click`. */
export function resolveCheckableClickState(rec, parsedPayload) {
  const propChecked = rec.props?.checked ?? rec.props?.isOn;
  const prevChecked = Boolean(propChecked ?? rec.lastChecked ?? rec.props?.defaultChecked);
  const kind = String(rec.props?.type || '').toLowerCase();
  const nextChecked =
    typeof parsedPayload?.checked === 'boolean' ? parsedPayload.checked : kind === 'radio' ? true : !prevChecked;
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
  const kind = String(targetRec.props?.type || '').toLowerCase();
  const name = targetRec.props?.name;
  if (kind === 'radio' && chk && typeof name === 'string' && name.length > 0) {
    for (const other of nodes.values()) {
      if (other === targetRec || other.destroyed || other.type !== 'input') continue;
      if (String(other.props?.type || '').toLowerCase() !== 'radio') continue;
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
export function restoreControlledCheckable(bn, targetRec, targetEl, type, setWritableProp, scheduleDirectCommit) {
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

/** Computes label-forwarded checkable activation state before firing the synthetic `click`. */
export function planLabelCheckableActivation(control) {
  if (!isCheckableRec(control)) return { isCheckable: false, willToggle: false, next: 0 };
  const kind = String(control.props?.type || '').toLowerCase();
  const wasChecked = Boolean(control.props?.checked ?? control.lastChecked ?? control.props?.defaultChecked);
  const willToggle = kind === 'checkbox' || !wasChecked;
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
  const isSwiftField = rec.type === 'swiftui-textfield' || rec.type === 'swiftui-securefield';
  const inputType = String(props.type || '').toLowerCase();
  const isRange = rec.type === 'swiftui-slider' || (rec.type === 'input' && inputType === 'range');
  const isTextLike =
    isSwiftField ||
    rec.type === 'TextInput' ||
    rec.type === 'bake-textinput' ||
    rec.type === 'textarea' ||
    (rec.type === 'input' && inputType !== 'checkbox' && inputType !== 'radio' && inputType !== 'range');

  if (isRange) {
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

  if (!isTextLike) return;

  // Apply defaultValue as initial value when value/text is undefined
  if (isInitial && props.value === undefined && props.text === undefined && props.defaultValue !== undefined) {
    if (typeof bn.attr === 'function') bn.attr(h, 'value', String(props.defaultValue));
    rec.lastValue = String(props.defaultValue);
  } else if (props.value !== undefined) {
    rec.lastValue = String(props.value);
  } else if (props.text !== undefined) {
    rec.lastValue = String(props.text);
  }

  const secure = Boolean(props.secureTextEntry || inputType === 'password' || rec.type === 'swiftui-securefield');
  if (secure && typeof bn.attr === 'function') {
    bn.attr(h, 'secureTextEntry', 'true');
  }

  const payload = {};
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
export function restoreControlledTextInput(
  bn,
  targetRec,
  targetEl,
  type,
  inputMetaObj,
  syncTargetValue,
  scheduleDirectCommit,
) {
  if ((type !== 'input' && type !== 'compositionend') || targetRec.destroyed) return;
  const composingSample = inputMetaObj?.data ? String(inputMetaObj.data) : String(targetRec.lastValue ?? '');
  if (type === 'input' && Boolean(inputMetaObj?.isComposing) && /[^\x00-\x7F]/.test(composingSample)) return;
  const p = targetRec.props;
  const inputType = String(p?.type || '').toLowerCase();
  const isControlledText =
    (targetRec.type === 'swiftui-textfield' ||
      targetRec.type === 'swiftui-securefield' ||
      targetRec.type === 'TextInput' ||
      targetRec.type === 'bake-textinput' ||
      targetRec.type === 'textarea' ||
      (targetRec.type === 'input' && inputType !== 'checkbox' && inputType !== 'radio' && inputType !== 'range')) &&
    (p?.value !== undefined || p?.text !== undefined);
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
