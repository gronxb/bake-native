import { describe, expect, it } from 'vitest';
import { type Ring, readRing } from './ring-pixels.ts';

type Colour = readonly [number, number, number];

/** A white picture of 100 by 100 pixels whose first `count` pixels have `colour`. */
function picture(colour: Colour, count: number) {
  const data = Buffer.alloc(100 * 100 * 4, 255);
  for (let i = 0; i < count; i++) data.set(colour, i * 4);
  return { width: 100, height: 100, data };
}

const FILLS: Record<Ring, Colour[]> = {
  // As written in tests/focus-ring, and the same colour in a Display P3 picture.
  page: [
    [224, 0, 224],
    [206, 43, 217],
  ],
  dialog: [
    [0, 224, 0],
    [103, 221, 67],
  ],
};

describe('readRing', () => {
  for (const ring of ['page', 'dialog'] as const) {
    const other = ring === 'page' ? 'dialog' : 'page';
    it(`sees the fill of the ${ring} and not that of the ${other}`, () => {
      for (const fill of FILLS[ring]) {
        expect(readRing(picture(fill, 400), ring)).toBe('ring');
        expect(readRing(picture(fill, 400), other)).toBe('no ring');
      }
    });
  }

  it('sees no ring in the colours of the page, the scrim, a caret or the buttons of a macOS window', () => {
    const others: Colour[] = [
      [255, 255, 255],
      [243, 244, 246],
      [156, 163, 175],
      [17, 24, 39],
      [0, 0, 0],
      [0, 122, 255],
      [255, 95, 87],
      [254, 188, 46],
    ];
    for (const colour of others)
      for (const ring of ['page', 'dialog'] as const) expect(readRing(picture(colour, 10000), ring)).toBe('no ring');
    // The green button of the window has a ring's colour, but it is far smaller than a control.
    expect(readRing(picture([40, 200, 64], 3), 'dialog')).toBe('no ring');
  });

  it('is neither yes nor no for a share between the limits', () => {
    expect(readRing(picture([0, 224, 0], 10), 'dialog')).toBe('no ring');
    expect(readRing(picture([0, 224, 0], 50), 'dialog')).toBe('unclear (0.50% of the picture)');
    expect(readRing(picture([0, 224, 0], 100), 'dialog')).toBe('ring');
  });
});
