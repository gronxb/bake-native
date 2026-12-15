// The web's submit key for a single-line field. The Enter that ends an IME composition (Korean,
// Japanese, Chinese) commits the word and does not submit: browsers mark it with isComposing,
// and some (Safari) only with keyCode 229.

/** True when the keydown `e` submits a single-line field. */
export function isSubmitKey(e) {
  return !!e && e.key === 'Enter' && !e.defaultPrevented && !e.isComposing && e.keyCode !== 229;
}
