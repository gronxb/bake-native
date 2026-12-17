// The native hosts hand JS their window size and scale as 32-bit floats (`updateViewport`), so a
// 1080px-wide Android screen at 2.625x arrives as 411.4285583496094 instead of 1080 / 2.625.
// These helpers undo the float32 rounding before an API reports the value.

/** The shortest decimal that rounds to the same float32 as `x` (2.625 stays 2.625). */
export function float32Decimal(x) {
  if (!Number.isFinite(x) || Math.fround(x) !== x) return x;
  for (let digits = 1; digits <= 9; digits++) {
    const v = Number(x.toPrecision(digits));
    if (Math.fround(v) === x) return v;
  }
  return x;
}

/**
 * A float32 length in points, as `pixels / scale` when it spans a whole number of device
 * pixels (what React Native reports), or else its shortest float32 decimal.
 */
export function float32Length(length, scale) {
  if (!Number.isFinite(length) || Math.fround(length) !== length) return length;
  const size = float32Decimal(length);
  const ratio = float32Decimal(scale);
  if (!(ratio > 0)) return size;
  const exact = Math.round(size * ratio) / ratio;
  return Math.fround(exact) === length ? exact : size;
}

/** The host viewport `{ width, height, scale, fontScale? }` with the float32 noise removed. */
export function hostViewport(vp) {
  const scale = typeof vp.scale === 'number' && vp.scale > 0 ? float32Decimal(vp.scale) : undefined;
  const fontScale =
    typeof vp.fontScale === 'number' && Number.isFinite(vp.fontScale) && vp.fontScale > 0
      ? float32Decimal(vp.fontScale)
      : undefined;
  return {
    width: typeof vp.width === 'number' ? float32Length(vp.width, scale ?? 1) : vp.width,
    height: typeof vp.height === 'number' ? float32Length(vp.height, scale ?? 1) : vp.height,
    scale,
    ...(fontScale !== undefined ? { fontScale } : {}),
  };
}
