import { expect, test } from 'vitest';
import { drawnTile, shiftInFrame } from './tile-place.ts';

const SIDE = 60;
const GAP = 4;
/** A 3x3 grid of soft pictures on white, from (0, 30) + `moved`. */
function screen(scale: number, moved = 0) {
  const [width, height] = [Math.round(188 * scale), Math.round(300 * scale)];
  const data = new Uint8Array(width * height * 3).fill(255);
  for (let j = 0; j < height; j++)
    for (let i = 0; i < width; i++) {
      const [x, y] = [(i + 0.5) / scale - moved, (j + 0.5) / scale - 30];
      const [k, l] = [Math.floor(x / (SIDE + GAP)), Math.floor(y / (SIDE + GAP))];
      const [u, v] = [x - k * (SIDE + GAP), y - l * (SIDE + GAP)];
      if (k < 0 || l < 0 || k > 2 || l > 2 || u >= SIDE || v >= SIDE) continue;
      data.set(
        [40 + 3 * u + 9 * k, 60 + 2 * v + 11 * l, 120 + 40 * Math.sin((u + 2 * v) / 9 + k + 3 * l)],
        (j * width + i) * 3,
      );
    }
  return { width, height, stride: width * 3, data };
}
const middle: [number, number, number, number] = [SIDE + GAP, 30 + SIDE + GAP, SIDE, SIDE];

test('the tile is found by its gaps, also from bounds that lie beside it', () => {
  const shot = screen(1);
  expect(drawnTile(shot, middle)).toEqual(middle);
  expect(drawnTile(shot, [middle[0] + 13, middle[1], SIDE, SIDE])).toEqual(middle);
  expect(drawnTile(shot, [0, 30, SIDE, SIDE])).toEqual([0, 30, SIDE, SIDE]);
});

test('a smaller frame shows the tile at the same place, or tells how far it moved', () => {
  const shot = screen(3);
  const tile = middle.map((v) => v * 3) as typeof middle;
  expect(drawnTile(shot, tile)).toEqual(tile);
  expect(shiftInFrame(screen(1), shot, tile)).toEqual([0, 0]);
  expect(shiftInFrame(screen(1, 9), shot, tile)).toEqual([9, 0]);
});
