import { createAdb } from '@bake-native/testing/adb';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// Scans the upper and lower light card-stock strips along the vertical center seam (`u = 0.50`)
// when a Holo Card is tilted hard toward a corner. Before full 2D affine shear transforms were
// implemented on Android (`View.setAnimationMatrix`), dropping the shear term tore the 8
// triangular tiles apart, exposing a dark background crack (`rgb < 60`) along the vertical center
// seam of the pink/cream card face.
function darkPixelsAlongCenterSeam(png: PNG, card: { x: number; y: number; width: number; height: number }) {
  const cx = Math.round(card.x + card.width * 0.5);
  let dark = 0;
  let total = 0;
  // Sample two light card-stock regions (name band + lower technique/footer area) avoiding the
  // dark illustration window (v ~ 0.14..0.52) and avoiding printed text strokes by taking the
  // brightest pixel across a small ±2px window around the seam.
  for (const [vStart, vEnd] of [
    [0.04, 0.11],
    [0.56, 0.94],
  ]) {
    const y0 = Math.round(card.y + card.height * vStart);
    const y1 = Math.round(card.y + card.height * vEnd);
    for (let y = y0; y <= y1; y += 2) {
      let minBright = 255;
      for (let dx = -3; dx <= 3; dx++) {
        const x = cx + dx;
        if (x < 0 || x >= png.width || y < 0 || y >= png.height) continue;
        const i = (y * png.width + x) * 4;
        const lum = Math.max(png.data[i], png.data[i + 1], png.data[i + 2]);
        if (lum < minBright) minBright = lum;
      }
      total++;
      if (minBright < 55) dark++;
    }
  }
  return { dark, total };
}

test(
  'Holo Card tilts in perspective without splitting along tile seams',
  { tags: [...scenarioTags('holo-cards'), 'parity'], timeout: 90000 },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'holo-cards');

    await screen.getByRole('button', 'Tear seal').tap();
    await screen.getByRole('button', 'Draw cards').tap();
    const flip = screen.getByRole('button', 'Flip ↻');
    await expect(flip).toBeVisible();
    await flip.tap();
    await expect(screen.getByText(/Front/).first()).toBeVisible();
    await expect(screen.getByRole('button', 'Helix')).toBeVisible();

    // Switching cards updates the heading and keeps the card responsive.
    await screen.getByRole('button', 'Vesper').tap();
    await expect(screen.getByText('Vesper').first()).toBeVisible();
    await screen.getByRole('button', 'Helix').tap();
    await expect(screen.getByText('Helix').first()).toBeVisible();

    if (platform === 'android') {
      const serial = process.env.E2E_ANDROID_SERIAL;
      if (!serial) throw new Error('E2E_ANDROID_SERIAL is required for Android seam verification');
      const adb = createAdb({ serial });
      const printBox = (await screen.getByTestId('card-print').boundingBox())!;
      expect(printBox.width).toBeGreaterThan(100);
      expect(printBox.height).toBeGreaterThan(150);

      // Android boundingBox is in physical pixels; confirm scale against screencap width.
      const baseShot = PNG.sync.read(await adb.screencap());
      const scale = printBox.width > baseShot.width * 0.4 ? 1 : baseShot.width / 402;
      const card = {
        x: printBox.x * scale,
        y: printBox.y * scale,
        width: printBox.width * scale,
        height: printBox.height * scale,
      };

      const corners: [string, number, number][] = [
        ['top-left', Math.round(card.x + card.width * 0.12), Math.round(card.y + card.height * 0.12)],
        ['bottom-right', Math.round(card.x + card.width * 0.88), Math.round(card.y + card.height * 0.88)],
      ];

      for (const [label, tx, ty] of corners) {
        await adb.shell(`input motionevent DOWN ${tx} ${ty}`);
        try {
          await new Promise((r) => setTimeout(r, 600));
          const tilted = PNG.sync.read(await adb.screencap());
          const { dark, total } = darkPixelsAlongCenterSeam(tilted, card);
          // A split seam exposes a long continuous vertical strip of dark background (#111018).
          expect(dark / Math.max(1, total), `${label} tilt must not split center seam (${dark}/${total})`).toBeLessThan(
            0.12,
          );
        } finally {
          await adb.shell(`input motionevent UP ${tx} ${ty}`);
        }
        await new Promise((r) => setTimeout(r, 250));
      }
    }
  },
);
