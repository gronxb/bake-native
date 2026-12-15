import { readFileSync } from 'node:fs';
import { PNG } from 'pngjs';
import { expect, test } from 'e2e';
import { exercisePack } from '../support/holo-cards/pack-gestures.ts';

test(
  'tear the seam, pull the card free, then tilt it without moving the page',
  {
    platforms: ['ios', 'android'],
    timeout: 120000,
  },
  async ({ app, screen }) => {
    await app.open();
    await exercisePack(screen);
  },
);

/** The mean color of the middle of a screenshot (the card without its corners and edges). */
function meanColor(path: string) {
  const png = PNG.sync.read(readFileSync(path));
  const sum = [0, 0, 0];
  let n = 0;
  for (let y = Math.floor(png.height * 0.2); y < png.height * 0.8; y++) {
    for (let x = Math.floor(png.width * 0.2); x < png.width * 0.8; x++) {
      const i = (y * png.width + x) * 4;
      for (let c = 0; c < 3; c++) sum[c] += png.data[i + c];
      n++;
    }
  }
  return sum.map((v) => v / n);
}

test(
  'the back and the front of a card differ at a glance',
  {
    platforms: ['ios', 'android'],
    timeout: 120000,
  },
  async ({ app, screen }) => {
    await app.open();
    const stage = await screen.getByTestId('pack-stage').boundingBox();
    if (!stage) throw new Error('The sealed pack needs a visible stage');
    const center = stage.x + stage.width / 2;
    const seam = stage.y + stage.height * 0.17;
    const middle = stage.y + stage.height * 0.5;
    const edge = stage.height * 0.21;
    await screen.swipe({ from: { x: center - edge, y: seam }, to: { x: center + edge, y: seam }, duration: 650 });
    await screen.getByRole('button', 'Draw cards').waitFor();
    await screen.swipe({ from: { x: center, y: middle }, to: { x: center, y: seam }, duration: 650 });
    const card = screen.getByTestId('card-print');
    const back = screen.getByRole('image', 'Card back');
    const front = screen.getByRole('image', /card front$/);
    await back.waitFor();
    const backColor = meanColor(await card.screenshot('back'));
    await screen.getByRole('button', 'Flip ↻').tap();
    await front.waitFor();
    const frontColor = meanColor(await card.screenshot('front'));

    // Both renderers use a deep crimson back and light stock on the front, so the flip changes
    // both hue and brightness.
    const luminance = ([r, g, b]: number[]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const distance = Math.hypot(...backColor.map((v, c) => v - frontColor[c]));
    expect(backColor[0] - backColor[2]).toBeGreaterThan(40);
    expect(luminance(frontColor) - luminance(backColor)).toBeGreaterThan(15);
    expect(distance).toBeGreaterThan(60);
    await expect(back).not.toBeVisible();
  },
);
