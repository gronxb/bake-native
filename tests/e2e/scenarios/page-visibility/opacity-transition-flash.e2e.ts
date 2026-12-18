import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/page-visibility: semi-transparent elements transitioning opacity — both on reveal from
// `display: none` (`display: none` -> `opacity: 0.5; transition: opacity 300ms`) and across
// `0 -> 0.5 -> 0.2 -> 0.5` transitions — must blend cleanly over #ffffff without flashing solid
// opaque #dc2626 (rgb 220, 38, 38) on any frame.

type StagePixelCounts = {
  /** Solid opaque #dc2626 (rgb ~220, 38, 38): must stay 0 across every semi-transparent frame. */
  opaqueRed: number;
  /** Semi-transparent #dc2626 over #ffffff (~rgb 238, 147, 147 at 0.5; ~248, 212, 212 at 0.2). */
  translucentPink: number;
};

function scanStagePixels(png: PNG, yStart: number): StagePixelCounts {
  let opaqueRed = 0;
  let translucentPink = 0;
  const { width, height, data } = png;
  const startY = Math.min(height, Math.max(0, Math.floor(yStart)));
  for (let y = startY; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      if (r > 180 && g < 75 && b < 75) {
        opaqueRed++;
      } else if (r > 210 && g >= 95 && g <= 230 && b >= 95 && b <= 230 && r - g >= 20 && Math.abs(g - b) <= 20) {
        translucentPink++;
      }
    }
  }
  return { opaqueRed, translucentPink };
}

test(
  'semi-transparent reveal from display:none and opacity transitions never flash opaque',
  { tags: [...scenarioTags('page-visibility'), 'parity'] },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'page-visibility');
    const status = screen.getByTestId('opacity-status').first();
    await expect(status).toHaveText('Opacity: reveal=hidden/0 step=0/0');

    // Exclude OS titlebar / top controls by scanning strictly below the opacity status row.
    const statusBox = (await status.boundingBox())!;
    const yStart = statusBox.y + statusBox.height;

    const readStage = async (name: string) =>
      scanStagePixels(PNG.sync.read(readFileSync(await app.screenshot(name))), yStart);

    const initial = await readStage('opacity-initial');
    expect(initial.opaqueRed, 'initial hidden swatches must have no opaque red pixels').toBe(0);
    expect(initial.translucentPink, 'initial hidden swatches must have no pink pixels').toBeLessThan(20);

    // 1. display: none -> display: block; opacity: 0.5; transition: opacity 300ms
    //    Must paint immediately at 0.5 (translucent pink) with ZERO opaque-red frames and ZERO transitionend.
    await screen.getByRole('button', 'Reveal half-opacity').tap();
    await expect(status).toHaveText('Opacity: reveal=shown/0 step=0/0');
    for (let sample = 0; sample < 3; sample++) {
      const counts = await readStage(`opacity-reveal-${sample}`);
      expect(counts.opaqueRed, `display:none reveal sample ${sample} flashed opaque red`).toBe(0);
      expect(counts.translucentPink, `display:none reveal sample ${sample} should paint at 0.5`).toBeGreaterThan(200);
      if (sample < 2) await new Promise((r) => setTimeout(r, 90));
    }
    await expect(status).toHaveText('Opacity: reveal=shown/0 step=0/0');

    // 2. 0 -> 0.5 transition: sample immediately + mid-transition + settled, never flashing opaque red.
    await screen.getByRole('button', 'Fade to 0.5').tap();
    for (let sample = 0; sample < 3; sample++) {
      const counts = await readStage(`opacity-0-to-05-${sample}`);
      expect(counts.opaqueRed, `0 -> 0.5 transition sample ${sample} flashed opaque red`).toBe(0);
      if (sample < 2) await new Promise((r) => setTimeout(r, 90));
    }
    await expect(status).toHaveText('Opacity: reveal=shown/0 step=0.5/1', { timeout: 5000 });
    const settledHalf = await readStage('opacity-0-to-05-settled');
    expect(settledHalf.opaqueRed, 'settled 0.5 must not be opaque red').toBe(0);
    expect(settledHalf.translucentPink, 'both 0.5 swatches should be visibly pink').toBeGreaterThan(400);

    // 3. 0.5 -> 0.2 -> 0.5 transitions: never flash opaque red on any frame.
    await screen.getByRole('button', 'Fade to 0.2').tap();
    for (let sample = 0; sample < 2; sample++) {
      const counts = await readStage(`opacity-05-to-02-${sample}`);
      expect(counts.opaqueRed, `0.5 -> 0.2 transition sample ${sample} flashed opaque red`).toBe(0);
      await new Promise((r) => setTimeout(r, 90));
    }
    await expect(status).toHaveText('Opacity: reveal=shown/0 step=0.2/2', { timeout: 5000 });

    await screen.getByRole('button', 'Fade to 0.5').tap();
    for (let sample = 0; sample < 2; sample++) {
      const counts = await readStage(`opacity-02-to-05-${sample}`);
      expect(counts.opaqueRed, `0.2 -> 0.5 transition sample ${sample} flashed opaque red`).toBe(0);
      await new Promise((r) => setTimeout(r, 90));
    }
    await expect(status).toHaveText('Opacity: reveal=shown/0 step=0.5/3', { timeout: 5000 });
  },
);
