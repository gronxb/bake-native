import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { CONDITIONS } from '../../../tilted-images/shared/conditions.ts';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/tilted-images (#995): the images of a turned card are drawn in each condition of shared/conditions.ts, and
// stay drawn. The colors are read from one picture per look. The test walks through all conditions and compares
// once at the end, so one run names every condition that fails, not only the first.

type Color = readonly [number, number, number];
const STAGE: Color = [32, 80, 192];
const PHOTO: Color = [192, 32, 64];
const TINT: Color = [32, 160, 96];
const half = (a: Color, b: Color): Color => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

// What a spot can look like, right or wrong. The nearest one names it, so a failure says what is missing.
// A veil of 0.08 changes a color by less than the tolerance, so under it a spot has the name of what is below.
const LOOKS: Record<string, Color> = {
  'stage only': STAGE,
  photo: PHOTO,
  tint: TINT,
  'photo under half tint': half(PHOTO, TINT),
  'stage under half tint': half(STAGE, TINT),
};
const LEFT: Record<number, string> = { 0.08: 'photo', 0.5: 'photo under half tint', 1: 'tint' };

/** The look of the spot at `x`, `y` in a picture of the bench, in CSS px of its 328 x 390. */
function look(png: PNG, x: number, y: number) {
  const i = 4 * (Math.floor((y * png.height) / 390) * png.width + Math.floor((x * png.width) / 328));
  const far = ([r, g, b]: Color) => Math.hypot(png.data[i] - r, png.data[i + 1] - g, png.data[i + 2] - b);
  const [name, color] = Object.entries(LOOKS).reduce((a, b) => (far(a[1]) <= far(b[1]) ? a : b));
  return far(color) < 40 ? name : `rgb(${[...png.data.subarray(i, i + 3)].join(', ')})`;
}

for (const id of ['tilted-images', 'tilted-images-react'] as const) {
  test(
    `${id}: the images of a turned card are drawn in every condition`,
    { tags: scenarioTags(id), timeout: 360000 },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      type Seen = { left: string; right: string; corner: string; control: string };
      const seen: Record<string, Seen> = {};
      const expected: Record<string, Seen> = {};
      for (const { id: condition, alpha, small } of CONDITIONS) {
        await expect(screen.getByText(`condition: ${condition}`)).toBeVisible();
        const [width, height] = small ? [160, 200] : [280, 390];
        const read = async (when: string): Promise<Seen> => {
          const file = await screen.getByTestId('bench').screenshot(`${id}-${condition}-${when}`);
          const png = PNG.sync.read(readFileSync(file));
          return {
            left: look(png, 0.25 * width, 0.6 * height),
            right: look(png, 0.75 * width, 0.6 * height),
            corner: look(png, 0.875 * width, 0.075 * height),
            control: look(png, 308, 25),
          };
        };
        // The clip cuts the top right corner of the print. Without the clip the photo reaches there.
        const drawn: Seen = { left: LEFT[alpha], right: 'photo', corner: 'stage only', control: 'photo' };
        // A browser and the desktop decode an image after the first frame, so the first looks may be too early.
        const end = Date.now() + 5000;
        while (JSON.stringify(await read('first')) !== JSON.stringify(drawn) && Date.now() < end) await sleep(200);
        // The look that counts is a later one: an image that was drawn once has to stay.
        await sleep(1000);
        seen[condition] = await read('later');
        expected[condition] = drawn;
        await screen.getByRole('button', 'Next').tap();
      }
      expect(seen).toEqual(expected);
    },
  );
}
