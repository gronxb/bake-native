import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { desktopColors } from '../../support/desktop-colors.ts';
import { only } from '../../support/platform.ts';

const srgb = [
  [238, 85, 51],
  [17, 204, 136],
  [119, 51, 204],
];

// Desktop screenshots include window decorations and can use a different scale from the UI tree.
// Locate the first solid patch in screenshot pixels, then keep its position for every assertion.
function patch(image: PNG, x: number, y: number, rgb: number[]) {
  for (let row = y; row < y + 24; row++) {
    for (let col = x; col < x + 24; col++) {
      const offset = 4 * (row * image.width + col);
      for (let c = 0; c < 3; c++) if (image.data[offset + c] !== rgb[c]) return false;
    }
  }
  return true;
}

function locate(image: PNG, initial: number[]) {
  for (let y = 0; y <= image.height - 24; y += 8) {
    for (let x = 0; x <= image.width - 24; x += 8) {
      if (patch(image, x, y, initial)) return { x, y };
    }
  }
  return null;
}

test(
  'a desktop module paints, requests its next frame and releases the surface',
  {
    ...only(['macos', 'windows'], 'The desktop plugin ABI sends BGRA frames to the GPUI window.'),
    tags: scenarioTags('system-modules-react'),
  },
  async ({ app, device, platform, screen }: Fixtures) => {
    await openScenario({ app, device, platform }, 'system-modules-react');
    const advance = screen.getByRole('button', 'Advance frame');
    await expect(advance).toBeVisible();
    const [initial, updated, background] = desktopColors(srgb);
    const shot = async (name: string) => PNG.sync.read(readFileSync(await app.screenshot(name)));
    let position: ReturnType<typeof locate> = null;
    await expect
      .poll(async () => {
        position = locate(await shot('surface-initial'), initial);
        return position !== null;
      })
      .toBe(true);
    const { x, y } = position!;
    await advance.tap();
    await expect.poll(async () => patch(await shot('surface-updated'), x, y, updated)).toBe(true);
    await screen.getByRole('button', 'Remove frame').tap();
    await expect.poll(async () => patch(await shot('surface-removed'), x, y, background)).toBe(true);
  },
);
