// What a key does to a control. A single-line field: the Enter that ends an IME composition (Korean,
// Japanese, Chinese) commits the word and does not submit: browsers mark it with isComposing,
// and some (Safari) only with keyCode 229.

/** True when the keydown `e` submits a single-line field. */
export function isSubmitKey(e) {
  if (!e || e.key !== 'Enter' || e.defaultPrevented || e.isComposing || e.keyCode === 229) return false;
  // A renderer may leave composition state on the original browser event.
  const original = e.nativeEvent;
  return !original?.isComposing && original?.keyCode !== 229;
}

/**
 * Calls `submit(text)` for a keydown that submits the field, and consumes that Enter. A submit
 * often moves focus (closing a sheet returns it to the button that opened it), and the rest of
 * the key, its keypress, would then click that button. React Native Web prevents it the same way.
 */
export function submitOnKey(e, submit) {
  if (!isSubmitKey(e)) return false;
  e.preventDefault();
  submit((e.currentTarget ?? e.target)?.value ?? '');
  return true;
}

/** Calls `run()` for the keydown of Enter or Space, which activate a button or a tab, and consumes the key. */
export function activateOnKey(e, run) {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  e.preventDefault();
  run();
}
