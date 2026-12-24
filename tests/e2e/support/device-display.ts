// The start of an Android run: font scale 1 and the display's own size and density. A run stopped
// with Ctrl-C can leave another one behind, and it changes every later layout and picture.
import type { Shell } from './animation-scale.ts';

const pause = (ms: number): void => void Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export interface DisplayOverrides {
  size?: string;
  density?: string;
  fontScale?: string;
}

/** What differs from the device's own display and from font scale 1 (nothing: an empty object). */
export function readDisplayOverrides(shell: Shell): DisplayOverrides {
  const size = shell('wm size');
  const density = shell('wm density');
  if (!/Physical size: \d+x\d+/.test(size) || !/Physical density: \d+/.test(density))
    throw new Error('`wm size` or `wm density` does not print the physical value');
  const override = (text: string) => /^Override \w+: (\S+)/m.exec(text)?.[1];
  // A missing font scale is 1: Android reads it with a fixed default, unlike the animation scales.
  const font = shell('settings get system font_scale').trim();
  return {
    size: override(size),
    density: override(density),
    fontScale: !font || font === 'null' || Number(font) === 1 ? undefined : font,
  };
}

export const describeOverrides = ({ size, density, fontScale }: DisplayOverrides) =>
  [size && `size ${size}`, density && `density ${density}`, fontScale && `font scale ${fontScale}`]
    .filter(Boolean)
    .join(', ');

/** Removes the overrides and returns what they were (empty: none). Throws when one stays. */
export function normalizeDisplay(shell: Shell, sleep = pause): string {
  const before = readDisplayOverrides(shell);
  if (before.size) shell('wm size reset');
  if (before.density) shell('wm density reset');
  if (before.fontScale) shell('settings put system font_scale 1');
  if (describeOverrides(before) === '') return '';
  for (let attempt = 0; ; attempt++) {
    const left = describeOverrides(readDisplayOverrides(shell));
    if (!left) return describeOverrides(before);
    if (attempt === 20) throw new Error(`the display override stays: ${left}`);
    sleep(100);
  }
}
