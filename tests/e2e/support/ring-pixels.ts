// Reads the focus ring of tests/focus-ring from a picture of the screen. No engine reports `:focus-visible`, so the
// fixture fills a control that shows its ring with a colour nothing else has. The share of the picture in that colour
// needs no scale and no window offset, so all five targets are read alike.
import type { PNG } from 'pngjs';

/** The fills of tests/focus-ring: magenta on the page, green in the dialog. */
export type Ring = 'page' | 'dialog';
export type RingReading = 'ring' | 'no ring' | `unclear (${string}% of the picture)`;

// A filled control covers about 4% of a phone's screen. The green button of a macOS window covers 0.03%.
const RING_PERCENT = 1;
const NOISE_PERCENT = 0.1;

// The differences leave room for a display with a wide colour space, whose pictures hold less pure colours.
const MATCH: Record<Ring, (r: number, g: number, b: number) => boolean> = {
  page: (r, g, b) => r - g > 90 && b - g > 90,
  dialog: (r, g, b) => g - r > 90 && g - b > 90,
};

/** Whether the picture shows that ring. A share between the two limits is neither, so it fails both checks. */
export function readRing(png: Pick<PNG, 'width' | 'height' | 'data'>, ring: Ring): RingReading {
  let count = 0;
  for (let i = 0; i < png.data.length; i += 4) if (MATCH[ring](png.data[i], png.data[i + 1], png.data[i + 2])) count++;
  const percent = (100 * count) / (png.width * png.height);
  if (percent >= RING_PERCENT) return 'ring';
  if (percent <= NOISE_PERCENT) return 'no ring';
  return `unclear (${percent.toFixed(2)}% of the picture)`;
}
