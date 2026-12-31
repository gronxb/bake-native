// ActivityIndicator on the web, for both renderers: a three-quarter ring in the indicator's
// `color`, turning once every 0.8 s, as the macOS and Windows hosts draw it (controls_paint.rs).

/**
 * The ring's style for a `side`-pixel indicator: its stroke is a tenth of the side, at least 1.5. A hidden one has
 * no `display` here, which would win over the browser's `[hidden]`.
 */
export function webSpinnerStyle(side, hidden) {
  return {
    ...(hidden ? null : { display: 'inline-block' }),
    boxSizing: 'border-box',
    borderRadius: '50%',
    borderStyle: 'solid',
    borderWidth: Math.max(1.5, side / 10),
    borderColor: 'currentColor',
    borderRightColor: 'transparent',
  };
}

/** Turns `el` once every 0.8 s until the returned function stops it. No Web Animations: no turn. */
export function spinWebElement(el) {
  if (!el || typeof el.animate !== 'function') return () => {};
  const turn = el.animate([{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }], {
    duration: 800,
    iterations: Infinity,
  });
  return () => turn.cancel();
}
