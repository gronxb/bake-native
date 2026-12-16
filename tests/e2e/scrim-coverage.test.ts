import { expect, test } from 'vitest';
import { cardRow } from './scrim-coverage.ts';

test("a dialog's card row is the middle of the longest light run down the screen", () => {
  // A card at the center, one below it (a fixed top in landscape), and a small light status bar.
  const light = (runs: [number, number][]) => (y: number) => !runs.some(([a, b]) => y >= a && y < b);
  expect(cardRow(light([[300, 500]]), 800)).toBe(399.5);
  expect(
    cardRow(
      light([
        [0, 20],
        [238, 402],
      ]),
      402,
    ),
  ).toBe(319.5);
  expect(cardRow(light([]), 800)).toBeUndefined();
});
