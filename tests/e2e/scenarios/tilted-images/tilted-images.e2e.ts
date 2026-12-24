import { readFileSync } from 'node:fs';
import { expect, test } from 'e2e';
import { PNG } from 'pngjs';
import { type Fixtures, openScenario, scenarioTags } from '../../scenarios.ts';

// tests/tilted-images (#995): an image under a turned clip and a half-transparent box is drawn at once, and stays
// drawn when the box turns opaque. The colors are read from pictures of the three stages.

type Color = readonly [number, number, number];
const STAGE: Color = [32, 80, 192];
const PHOTO: Color = [192, 32, 64];
const TINT: Color = [32, 160, 96];
const half = (a: Color, b: Color): Color => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2];

// What a spot can look like, right or wrong. The nearest one names it, so a failure says what is missing.
const LOOKS: Record<string, Color> = {
  'stage only': STAGE,
  photo: PHOTO,
  tint: TINT,
  'photo under half tint': half(PHOTO, TINT),
  'stage under half tint': half(STAGE, TINT),
};

/** The look of the spot at `x`, `y` in a picture of a stage, in CSS px of its 160 x 200. */
function look(png: PNG, x: number, y: number) {
  const i = 4 * (Math.floor((y * png.height) / 200) * png.width + Math.floor((x * png.width) / 160));
  const far = ([r, g, b]: Color) => Math.hypot(png.data[i] - r, png.data[i + 1] - g, png.data[i + 2] - b);
  const [name, color] = Object.entries(LOOKS).reduce((a, b) => (far(a[1]) <= far(b[1]) ? a : b));
  return far(color) < 40 ? name : `rgb(${[...png.data.subarray(i, i + 3)].join(', ')})`;
}

for (const id of ['tilted-images', 'tilted-images-react'] as const) {
  test(
    `${id}: images under a turned clip and a half-transparent box are drawn`,
    { tags: scenarioTags(id) },
    async ({ app, device, platform, screen }: Fixtures) => {
      await openScenario({ app, device, platform }, id);

      const stages = async (when: string) => {
        const seen: Record<string, Record<string, string>> = {};
        for (const name of ['tilted', 'stack', 'plain']) {
          const png = PNG.sync.read(readFileSync(await screen.getByTestId(name).screenshot(`${id}-${name}-${when}`)));
          seen[name] = { left: look(png, 40, 120), right: look(png, 120, 120), corner: look(png, 140, 15) };
        }
        return seen;
      };
      // The turned clip cuts the top right corner of the print. Without it the photo reaches there.
      const expected = (left: string) => ({
        tilted: { left, right: 'photo', corner: 'stage only' },
        stack: { left, right: 'photo', corner: 'stage only' },
        plain: { left, right: 'photo', corner: 'photo' },
      });

      // Polled, because a browser and the desktop decode an image after the first frame.
      await expect(screen.getByText('veil: half')).toBeVisible();
      await expect.poll(() => stages('half'), { timeout: 15000 }).toEqual(expected('photo under half tint'));
      await screen.getByRole('button', 'Veil').tap();
      await expect(screen.getByText('veil: solid')).toBeVisible();
      await expect.poll(() => stages('solid'), { timeout: 15000 }).toEqual(expected('tint'));
    },
  );
}
