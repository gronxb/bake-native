// The pixels of a line of text in which one word stands in a colored box (`background` and `padding`).
import type { PNG } from 'pngjs';
import type { Rect } from './row-pixels.ts';

export interface BoxedWord {
  /** First and last column of the box, in CSS px from the left of the line. Undefined: no box is drawn. */
  readonly box?: { readonly left: number; readonly right: number };
  /** Pixels of the letters before, in and after the box. Without a box all of them are `before`. */
  readonly before: number;
  readonly inside: number;
  readonly after: number;
  /** CSS px between the left edge of the box and its first letter. */
  readonly padding: number;
}

// Wide enough for sRGB and Display P3 screenshots.
const isBox = (r: number, g: number, b: number) => r > 215 && g > 165 && g < 235 && b < 110;
const isLetter = (r: number, g: number, b: number) => b > 150 && r < 110 && g < 130;

/** `line`: the box of the text in CSS px. `scale`: pixels of the picture for one CSS px. */
export function readBoxedWord(png: PNG, line: Rect, scale: number): BoxedWord {
  const x0 = Math.max(0, Math.floor(line.x * scale)),
    x1 = Math.min(png.width, Math.ceil((line.x + line.width) * scale));
  const y0 = Math.max(0, Math.floor(line.y * scale)),
    y1 = Math.min(png.height, Math.ceil((line.y + line.height) * scale));
  const columns = (is: typeof isBox) =>
    Array.from({ length: Math.max(0, x1 - x0) }, (_, i) => {
      let count = 0;
      for (let y = y0; y < y1; y++) {
        const at = (y * png.width + x0 + i) * 4;
        if (is(png.data[at], png.data[at + 1], png.data[at + 2])) count++;
      }
      return count;
    });
  const box = columns(isBox),
    letters = columns(isLetter);
  const sum = (from: number, to: number) => letters.slice(from, to).reduce((a, b) => a + b, 0);
  const left = box.findIndex((n) => n > 0),
    right = box.findLastIndex((n) => n > 0);
  if (left < 0) return { before: sum(0, letters.length), inside: 0, after: 0, padding: 0 };
  const first = letters.findIndex((n, i) => i >= left && n > 0);
  return {
    box: { left: left / scale, right: (right + 1) / scale },
    before: sum(0, left),
    inside: sum(left, right + 1),
    after: sum(right + 1, letters.length),
    padding: first < 0 ? 0 : (first - left) / scale,
  };
}
