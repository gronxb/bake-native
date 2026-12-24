import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';
import { atRest } from '../../support/at-rest.ts';
import { isMobile } from '../../support/platform.ts';
import { scrollPageUntilVisible } from '../../support/scroll.ts';
import { VIEWPORT } from '../../support/viewport.ts';

// The Images screen (tests/images) has an <ImageBackground> of 200 x 80 with a purple picture of 40 x 20 and a
// yellow label of 96 x 32 at 8, 8. Neither the box nor the label has a `position`. The picture fills the box and
// lies behind the label.

type Match = (r: number, g: number, b: number) => boolean;
// Wide enough for a Display P3 screenshot.
const purple: Match = (r, g, b) => r > 90 && r < 160 && g < 80 && b > 160;
const yellow: Match = (r, g, b) => r > 220 && g > 190 && b < 150;

/** The share of the pixels from `left`, `top` to `right`, `bottom` that match. */
function share(png: PNG, [left, top, right, bottom]: number[], match: Match): number {
  let all = 0;
  let found = 0;
  for (let y = Math.ceil(top); y < Math.floor(bottom); y++) {
    for (let x = Math.ceil(left); x < Math.floor(right); x++) {
      const i = (y * png.width + x) * 4;
      all++;
      if (match(png.data[i], png.data[i + 1], png.data[i + 2])) found++;
    }
  }
  return found / all;
}

for (const id of ['images', 'images-react'] as const) {
  const renderer = id === 'images' ? 'octane' : 'react';
  test(
    `${renderer} fills an ImageBackground with its picture, behind the text`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);
      await expect(screen.getByText('Images', { exact: true }).first()).toBeVisible();
      await scrollPageUntilVisible(
        screen,
        isMobile(platform),
        screen.getByText('Text on a picture that fills its box', { exact: true }),
      );
      const box = await atRest(screen.getByTestId('hero'));
      const picture = (await screen.getByRole('image', 'hero picture').boundingBox())!;
      const unit = box.width / 200;
      const boxes = `box ${JSON.stringify(box)}, picture ${JSON.stringify(picture)}`;
      for (const side of ['x', 'y', 'width', 'height'] as const) {
        expect(
          Math.abs(picture[side] - box[side]) / unit,
          `the picture has the ${side} of its box: ${boxes}`,
        ).toBeLessThan(1.5);
      }
      expect(Math.abs(box.height / unit - 80), `the box is 200 x 80: ${boxes}`).toBeLessThan(1.5);

      const png = PNG.sync.read(readFileSync(await app.screenshot(`image-background-${renderer}`)));
      const scale = png.width / (device ? (await device.viewport()).width : VIEWPORT.width);
      /** A part of the box in CSS px, two away from its edges, as pixels of the screenshot. */
      const part = (left: number, top: number, right: number, bottom: number) => [
        (box.x + (left + 2) * unit) * scale,
        (box.y + (top + 2) * unit) * scale,
        (box.x + (right - 2) * unit) * scale,
        (box.y + (bottom - 2) * unit) * scale,
      ];
      expect(share(png, part(104, 0, 200, 80), purple), 'the picture is to the right of the label').toBeGreaterThan(
        0.95,
      );
      expect(share(png, part(0, 40, 200, 80), purple), 'the picture is below the label').toBeGreaterThan(0.95);
      expect(share(png, part(8, 8, 104, 40), yellow), 'the label lies above the picture').toBeGreaterThan(0.5);
    },
  );
}
